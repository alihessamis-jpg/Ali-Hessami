# Daily Case Challenge (کیس روز)

One board-level pediatric nephrology case per day on **Today**, solved stage by
stage, archived at `/daily-case`.

## Pieces

| Part | Where |
|---|---|
| Tables, RLS, topic seed, owner-scoped search, Vault secret, cron | `daily_case_migration.sql` |
| Resume cron (every minute), recorded as it runs in the DB | `daily_case_resume_migration.sql` |
| Backoff (`next_attempt_at`), 3 h / 40 min caps, 08:10 UTC retry, failed rows kept | `daily_case_resilience_migration.sql` (run after the two above) |
| Pipeline phases, repairs, retries (testable, deps injected) | `supabase/functions/generate-daily-case/pipeline.ts` + `tests/pipeline.test.ts` |
| Generation / grading / case chat | `supabase/functions/generate-daily-case/` (deploy with `verify_jwt = false`; it checks the JWT or the secret itself) |
| Today card | `src/components/dailyCase/DailyCaseCard.tsx` |
| Case page (stages, hints, skip, feedback, chat, uploads, final) | `src/pages/DailyCasePage.tsx` |
| Archive + per-topic stats | `src/pages/DailyCaseArchivePage.tsx` |
| Scoring / streak / stats (unit-tested) | `src/lib/dailyCase.ts` |

## How a case is made

1. **Topic**: `case_topics` (55 board topics, seeded per user). Priority =
   days since last used (capped) + weakness (100 − average first-attempt score);
   topics used in the last 10 days are held back. Earlier cases of the same
   topic are passed to the model as "do not repeat".
2. **Difficulty**: moderate / hard / board-killer, moved up when the last 5
   scores average ≥ 85, down when < 55.
3. **Retrieval** (no model): `case_search_library()` per short search term over
   the user's library + guidelines + atlas; Harriet Lane monographs for the
   topic's drugs (`drug_reference`); figures from `library_chapter_figures`.
4. **Generate** in two halves (stages 1–4, then 5–7 + closing fields) →
   JSON schema → repair → validator. The schema pins each half's stage keys
   and count (Gemini `responseSchema`), and the prompt ends with the output
   contract again: the stage order and the exact list of valid `[S#]` ids.
   - **Stage repair**: stages are re-ordered, extras and duplicates dropped;
     a missing (or empty) stage is re-asked on its own in a short `fill` call.
   - **Citation repair**: `[S#]` ids that were never in SOURCES are removed;
     a claim left with none reads «منبع در Nephron یافت نشد». Only a case with
     no valid citation at all is rejected. Removed ids are logged in
     `self_check.citationRepairs`.
   - Anything else the validator rejects is retried with the errors as
     feedback.
5. **Self-check** (second model call): lab arithmetic, doses vs Harriet Lane,
   eGFR, citation support, spoilers, figure relevance. Major issues → one
   **repair** call.

Each step is its own edge invocation (the free plan kills a function after
150 s), chained by the function calling itself with the Vault secret.
Progress is on the row (`phase`, `phase_at`, `work`, `next_attempt_at`).

### Retries

Each phase gets up to **4 model calls**. Provider errors — quota (429),
outage (503), timeout (504) — do not fail the case: the row stays
`generating`, `error` holds the last provider message, and
`next_attempt_at` is set **1, 5, then 15 min** ahead (a timeout also shrinks
the prompt, keeping drug monographs and every source the first half cites).
The every-minute cron `daily_case_resume_stalled()` restarts a row when its
`next_attempt_at` has passed, or when its phase has not moved for 3 min (the
worker died). It fails a row that is still generating after **3 h** (daily)
or **40 min** (extra case).

**Spent daily quota.** A Gemini 429 for a daily quota is project-wide: the
router cools down *every* Gemini model until midnight Pacific (11:30 Tehran
in winter, 10:30 in summer) and goes straight to the fallback engines, instead
of burning one request per Gemini model. When every engine is then limited
(429), the row waits until the first engine is usable again — for Gemini's
quota that is the reset (+2 min) — instead of 1/5/15 min; this one wait does
not use up an attempt, and `work.quotaResetAt` makes the 3 h / 40 min cap
count from the reset (`daily_case_quota_wait_migration.sql`). The error is
stored as `AI (429, quota): …`; while it is the last error of a failed case,
the app disables «ساخت دوباره» and says when the case will be built again.

**Groq fallback (lean, chunked).** Groq's `on_demand` tier allows 8 000
tokens per minute and counts the request's `max_tokens` too, so the full
prompt (8–14 k tokens) always failed with 413. A Groq call now gets a lean
prompt (≤ ~6 000 estimated input tokens: up to 6 shortened passages, cited
ones first, drug monographs only for management; a compact instruction
block; a one-line JSON shape instead of the schema) and writes only one
chunk: presentation+exam, labs+imaging, workup+diagnosis, management+closing
fields. Chunks are kept in `work.partial` and the next one runs 60 s later
(TPM window). If Gemini is back in between, it finishes the half in one
call. The self-check and repair are never sent to Groq (too large); the case
is then published unchecked. Env: `GROQ_TPM_LIMIT` (default 8000),
`GROQ_LEAN_INPUT_TOKENS` (default 6000).

**Logs.** Before each engine call: `sending provider=… model=…
est_input_tokens=… max_out=…`; after it, one summary line per attempt:
`attempt provider=… model=… in≈… max_out=… → ok in=… out=…` or
`→ error <status> <kind>` (`(provider-wide)` for a project quota), and
`→ skipped cooldown` for engines not tried.

Failed rows stay in `daily_cases` as a log; the one-daily-case-per-day index
ignores them. The UI never shows them as cases: the archive mentions failures
from the last 2 days in one line, and Today shows a readable error with
«ساخت دوباره».

Nothing image-like is generated: imaging is a text report; pathology links
to real library figures; users can upload their own de-identified images
(private `imaging` bucket, `{uid}/daily-cases/...`).

## Scoring

Each of the 7 stages is worth 1/7. Free text is graded 0–10 by the model
against the stage rubric (falls back to keyword matching if the AI is
unavailable); mcq by key. Each hint costs 25 % of that stage; Skip = 0.
A completed case under 70 is added to the Leitner review queue
(`reading_items`, origin `Daily Case`, first review tomorrow).

## Cron

`daily-case-generator`: `30 23 * * *` UTC = **03:00 Asia/Tehran** (no DST in
Iran since 2022). It POSTs `{"action":"cron"}` with header `x-case-secret`
read from Vault (`daily_case_secret`). Check / change it:

```sql
select jobname, schedule, active from cron.job;
select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'daily-case-generator') order by start_time desc limit 5;
select cron.alter_job((select jobid from cron.job where jobname = 'daily-case-generator'), schedule := '30 23 * * *');
```

`daily-case-retry`: `10 8 * * *` UTC = 11:40 Tehran (after the Gemini daily quota resets at midnight Pacific), same body. The `cron`
action is idempotent — a ready or still-live case is left alone — so this
only rebuilds a day whose case failed. `daily-case-resume`: every minute, see
*Retries*.

If the case isn't there when Today opens (cron failed), the card requests it.
A failed day is not rebuilt automatically on every visit (that would burn
quota); the card offers «ساخت دوباره».

## AI provider and quota

Same rule as the assistant: Claude if `ANTHROPIC_API_KEY` is set, otherwise
Gemini (`GEMINI_API_KEY`). On the free Gemini tier the daily request quota is
small and shared with the assistant: one case costs 2–4 requests, each
free-text answer 1, each chat question 1. When the quota is hit, grading falls
back to keyword matching and chat says so. Optional env: `CASE_PROVIDER`,
`CASE_MODEL`, `DAILY_CASE_PHASE_MS` (raise on a paid plan).
