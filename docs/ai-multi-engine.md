# Nephron AI Multi-Engine

Provider-independent routing with automatic fallback for the `assistant` Edge Function.
Default chain: **Gemini (free) → Groq (free) → OpenRouter (free models) → OpenAI (paid, guarded)**.
Anthropic is optional and only used when it is explicitly listed in `AI_PROVIDER_ORDER`.

> Status: implemented and covered by mocked tests. **No provider has been verified against a live API
> yet.** Treat each provider as unverified until its key is configured and a real request has succeeded
> (see "Verifying a provider" below). Nothing has been deployed and the migration has not been applied.

---

## 0. Baseline (before this change)

Audit of commit `4b01d72`:

| Area | Behaviour before |
|---|---|
| Provider | One provider per deployment: Claude if `ANTHROPIC_API_KEY` is set, otherwise Gemini (`ASSISTANT_PROVIDER` forces one). |
| Fallback | Gemini only: retries across several Gemini models (env list or auto-discovered Flash models), up to 2 waits of 6 s/15 s. No other provider. |
| Patient Mode | Sent the de-identified case to whichever provider was active — **including the Gemini free tier**. |
| Cost | Not tracked. |
| Cooldowns | In-memory only (`lastGoodModel`). |
| Errors | Raw provider error text (up to 300 chars) was shown to the user. |
| Deployed | Supabase project `alihessamis-Nephro2` (ap-southeast-2): `assistant` v11 (`verify_jwt: true`), `generate-daily-case` v5, `suggest-chapter-content` v5, `Send-followup-digest` v4. Tables `ai_conversations` (14 rows) and `ai_messages` (25 rows) exist. Checked read-only; nothing changed. |
| Tests | `vitest run`: 11 files, **93 passed**. `eslint .`: 0 errors, 30 warnings. `tsc -b`: clean. No tests for the Edge Function. |

---

## 1. Architecture

```
 Browser (React)                        Supabase Edge Function  `assistant`  (Deno)
 ───────────────                        ────────────────────────────────────────────────────────────
 AssistantChat ──POST + user JWT──────► index.ts
   ▲  SSE: meta · provider · step ·       │  1. load conversation / mode
   │       delta · reset · final ·        │  2. privacyPolicy.eligibleTargets(mode)  ── none? → Persian 503, nothing sent
   │       sources · done · error         │  3. de-identify + scrub + last-line leak check (unchanged)
   │                                      │  4. aiRouter.routeChat ────────────────────────────────────┐
   │                                      │                                                             │
   │                                      │   for each eligible target (provider/model) in order:       │
   │                                      │     providerHealth: cooling down? → skip                    │
   │                                      │     costControl: paid? kill switch + price + budget → skip   │
   │                                      │     send `provider` (+ notice on fallback), `reset` on restart│
   │                                      │     fresh ChatSession(system, history, user turn, tools)     │
   │                                      │       round ─► tool calls ─► tools.runTool (RLS RPCs) ─► round│
   │                                      │     errorClassifier on failure:                              │
   │                                      │       5xx/network/timeout → retry once (backoff+jitter)      │
   │                                      │       429/quota/unavailable → cooldown, next target          │
   │                                      │       auth/400/config → stop (no switching)                  │
   │                                      │                                                             │
   │                                      │   providers/  gemini.ts · openaiCompat.ts (groq, openrouter, │
   │                                      │               openai) · anthropic.ts (opt-in)                │
   │                                      │◄────────────────────────────────────────────────────────────┘
   │                                      │  5. validate citations against the source registry
   └──────────────────────────────────────┤  6. save ai_messages (meta: provider, model, attempts, usage, cost)
                                          │
                     service-role client  ▼  (bookkeeping only; no RLS policies → not client-accessible)
                     ai_provider_health (cooldowns) · ai_usage_events (tokens, cost) · ai_paid_spend()
```

Key rule: a retry or fallback **restarts the whole generation** in a new provider session from the same
`SessionInit`. Provider-specific state (Gemini thought signatures, OpenAI `tool_call_id`s, Anthropic
content blocks) never crosses providers. Before a restart the browser receives the existing `reset`
event, so partial text from the failed engine is cleared and never concatenated with the new answer.

The retrieval layer is untouched: the same six tools (`search_library`, `search_cards`, `search_questions`,
`chapter_outline`, `read_section`, `drug_reference`, plus the existing `search_formulary`), the same SQL
functions, the same `Registry` (source ids de-duplicated by source key, seeded from earlier turns), the same
citation validation, so the same passages and `[S#]` ids are available whichever engine answers.

## 2. Files

**New** (`supabase/functions/assistant/`)

| File | Purpose |
|---|---|
| `providerTypes.ts` | Provider-neutral interfaces: `ProviderTarget`, `ChatSession` (stream round, submit tool results), usage, tool defs |
| `aiRouter.ts` | Router: eligibility, cooldown skip, budget check, retries, fallback, reset, Persian failure messages, config from env |
| `errorClassifier.ts` | Normalised `ProviderError` kinds, Retry-After / RetryInfo parsing, cooldown lengths |
| `providerHealth.ts` | Cooldowns: memory cache + `ai_provider_health` table |
| `costControl.ts` | Usage events, price table, kill switch, daily / monthly / hard-ceiling / per-request limits |
| `privacyPolicy.ts` | Mode-aware eligibility (Patient Mode) + identifier scrub (moved unchanged) |
| `toolDefinitions.ts` | Neutral tool schemas + Gemini / OpenAI / Anthropic translations |
| `tools.ts` | Tool implementations, `Registry`, `caseFromContext`, citation validation (moved unchanged) |
| `prompt.ts` | System prompt (moved unchanged) |
| `conversation.ts` | History rebuild (unchanged rules) |
| `flashcards.ts` | Flashcard prompt, schema, JSON parsing and source verification |
| `transcribe.ts` | Voice transcription (Gemini only, moved unchanged; raw error bodies no longer logged) |
| `providers/http.ts` | POST with timeout, SSE reader with stall timeout |
| `providers/gemini.ts` | Gemini adapter (+ existing model discovery) |
| `providers/openaiCompat.ts` | OpenAI Chat Completions adapter shared by Groq / OpenRouter / OpenAI |
| `providers/groq.ts`, `openrouter.ts`, `openai.ts`, `anthropic.ts`, `common.ts` | Per-provider env config |
| `tests/*.test.ts`, `tests/helpers.ts` | Mocked tests (vitest) |

**New elsewhere:** `assistant_phase3_multi_engine_migration.sql`, `supabase/functions/.env.example`, this document.

**Modified:** `supabase/functions/assistant/index.ts` (now orchestration only), `src/lib/api/assistant.ts`
(`provider` event, engine metadata), `src/components/assistant/AssistantChat.tsx` (engine indicator, fallback
notice, per-answer provider/model), `src/index.css` (3 small styles).

Not modified: retrieval migrations, other Edge Functions (`generate-daily-case` keeps its own Gemini/Claude
logic), clinical modules, patient data.

## 3. Secrets (server-side only)

All are Edge Function secrets. None is a `VITE_` variable, none reaches the browser, none is stored in a
client-readable table. Full annotated list: `supabase/functions/.env.example`.

| Secret | Required | Notes |
|---|---|---|
| `GEMINI_API_KEY`, `GEMINI_MODEL` | for Gemini | Already set in production (do not overwrite). `GEMINI_FALLBACK_MODELS`, `GEMINI_TIER` optional |
| `GROQ_API_KEY`, `GROQ_MODEL` | for Groq | No default model id. `GROQ_FALLBACK_MODELS`, `GROQ_SUPPORTS_TOOLS`, `GROQ_JSON_MODE` optional. `GROQ_MAX_INPUT_TOKENS` (default 6500 on the free tier, 0 = off): chat rounds bigger than this get their library excerpts shortened (source ids kept), then old turns dropped, so Groq's 8000 tokens-per-minute limit doesn't reject them with 413 |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | for OpenRouter | Use a `:free` id. `OPENROUTER_FALLBACK_MODELS`, `OPENROUTER_DATA_COLLECTION` optional |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | for OpenAI | Paid; also needs the cost settings below |
| `AI_PROVIDER_ORDER` | no | Default `gemini,groq,openrouter,openai` |
| `AI_MAX_PROVIDER_ATTEMPTS` | no | Default 6 (incl. retries) |
| `AI_PROVIDER_TIMEOUT_MS` | no | Default 45000 (first response and max stall between chunks) |
| `AI_TOTAL_DEADLINE_MS`, `AI_SAME_PROVIDER_RETRIES`, `AI_RETRY_BASE_MS` | no | 140000 / 1 / 800 |
| `AI_MAX_FAILURES_PER_PROVIDER` | no | 2 — after this many busy/timeout/network/server failures in one request, the provider's remaining models are skipped and the next provider is tried |
| `AI_FIRST_RESPONSE_MS` | no | 20000 — chat only: a provider that hasn't started answering (text or tool call) within this time is dropped for the next one; later stalls still use `AI_PROVIDER_TIMEOUT_MS` |
| `AI_ALLOW_PAID_FALLBACK` | for paid | Kill switch; unset = **no paid calls** |
| `AI_DAILY_PAID_BUDGET_USD` | for paid | Unset = no paid calls |
| `AI_MONTHLY_PAID_BUDGET_USD`, `AI_PAID_HARD_CEILING_USD` | recommended | |
| `AI_PAID_MAX_COST_PER_REQUEST_USD` | no | Default 0.05 |
| `AI_PRICE_OPENAI_INPUT_PER_MTOK`, `AI_PRICE_OPENAI_OUTPUT_PER_MTOK` | for paid | USD / 1M tokens from OpenAI's current price page. No price = never called |
| `AI_PATIENT_APPROVED_PROVIDERS` | for Patient Mode | Empty = Patient Mode refused |
| `SUPABASE_SERVICE_ROLE_KEY` | automatic | Provided by Supabase to every Edge Function; used only for the two bookkeeping tables |

`ASSISTANT_PROVIDER` is no longer read by the assistant (it still affects `generate-daily-case`).

## 4. Database migration

`assistant_phase3_multi_engine_migration.sql` — additive only (two new tables, one function; nothing
altered or deleted). Apply when you approve it, e.g. Supabase Dashboard → SQL Editor → paste → Run, or
`psql "$DATABASE_URL" -f assistant_phase3_multi_engine_migration.sql`.

Without it the assistant still works with free providers, cooldowns are per-instance only, usage isn't
recorded, and **paid providers stay blocked** (the budget guard fails closed).

## 5. Configuring each provider

Get keys from each provider's own console (Google AI Studio, Groq Console, OpenRouter → Keys, OpenAI
Platform). Choose model ids from each provider's **current** model list; none is hard-coded (except the
pre-existing Gemini fallback default `gemini-3.8-flash`, kept so the current deployment keeps working).

- **Gemini**: `GEMINI_API_KEY`, `GEMINI_MODEL`. Leave `GEMINI_FALLBACK_MODELS` empty to keep the existing
  auto-discovery of other Flash models. Free tier: Google may use prompts to improve its products.
- **Groq**: `GROQ_API_KEY`, `GROQ_MODEL` = a model Groq documents as supporting tool use. If you pick one
  that doesn't, set `GROQ_SUPPORTS_TOOLS=false` (it is then used only for flashcards/translation).
- **OpenRouter**: `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` = a `:free` model. At start-up the function
  reads OpenRouter's model list and drops a model from chat if its `supported_parameters` lack `tools`.
  A model id without `:free` is billed and treated as paid (kill switch + budget apply).
- **OpenAI**: `OPENAI_API_KEY`, `OPENAI_MODEL`, the two `AI_PRICE_OPENAI_*` values, `AI_ALLOW_PAID_FALLBACK=true`,
  `AI_DAILY_PAID_BUDGET_USD` (and ideally monthly + ceiling).

Set with the CLI (only the names you pass are written; existing secrets are untouched):

```bash
supabase secrets set GROQ_API_KEY=... GROQ_MODEL=... --project-ref yguoxkixgsjoellewvch
supabase secrets list --project-ref yguoxkixgsjoellewvch   # names only
```

## 6. Deploying the Edge Function

After review and your approval:

```bash
# 1) apply the migration (section 4)
# 2) set secrets (section 5)
# 3) deploy — keeps JWT verification on, as today
supabase functions deploy assistant --project-ref yguoxkixgsjoellewvch
# 4) frontend: merge to main → Vercel builds as usual (no new frontend env vars)
```

Rollback: `git revert` and redeploy; the new tables can stay (nothing reads them in the old version).

### Verifying a provider

A provider is operational only after a real request succeeds. Temporarily set
`AI_PROVIDER_ORDER=<provider>` (one name), ask a Study-mode question, and confirm the answer shows that
engine under the message. Check `supabase functions logs assistant` for `targets` and any
`provider attempt failed` lines, and (after the migration) `select * from ai_usage_events order by id desc limit 5`.
Restore the full order afterwards.

## 7. Tests

`npm test` (vitest) — all provider traffic is mocked; no keys or credits used.

Result on this branch: **14 files, 146 tests passed** (93 existing + 53 new). `eslint .`: 0 errors (same 30
pre-existing warnings). `tsc -b` + `vite build`: clean. `deno check supabase/functions/assistant/index.ts`: clean.

| # | Requirement | Test |
|---|---|---|
| 1 | Gemini success | `multiEngine › 1` |
| 2 | Gemini 429 → Groq (cooldown, no same-provider retry, notice) | `› 2` |
| 3 | Gemini timeout → Groq (+ stalled stream) | `› 3`, `› 3b` |
| 4 | Groq failure → OpenRouter | `› 4` |
| 5 | All free fail → permitted OpenAI, cost recorded | `› 5` |
| 6 | Budget exhausted / kill switch / no price / monthly / ceiling | `› 6`, `6b`, `6c` |
| 7 | Invalid key → no switching; 400 → no switching | `› 7`, `7b` |
| 8 | Invalid tool args / DB error → back to the model, no fallback | `› 8` |
| 9 | Partial stream → reset → clean fallback answer | `› 9` |
| 10 | Tool calling on Gemini, Groq, OpenRouter (native formats) | `› 10a`, `10b ×2` |
| 11 | Citations preserved, ids stable across providers, invented ids dropped | `› 11`, `11b` |
| 12 | Patient Mode refuses free providers, uses approved paid one only | `› 12`, `12b`, `12c` |
| 13 | History intact and identical for every provider | `› 13` |
| 14 | Flashcards: validation, provider-aware JSON, Patient policy | `› 14a–c` |
| 15 | Voice transcription (Gemini only) | `› 15`, `15b` |
| – | Error classification, Retry-After, env config, provider set-up | `errorClassifier.test.ts`, `providerConfig.test.ts` |

## 8. Cost control

- Free targets are always tried first (order from `AI_PROVIDER_ORDER`).
- A paid target is called only if: kill switch on, price configured, daily limit set, and
  `spent + AI_PAID_MAX_COST_PER_REQUEST_USD` stays within the daily limit, the monthly limit and the
  all-time hard ceiling (spend read from `ai_usage_events` via `ai_paid_spend()`). If the store can't be
  read, paid calls are blocked.
- During a paid answer the running cost is checked after every tool round: at the per-request amount the
  model is told to answer now; at twice that the generation stops.
- Every attempt (success or error, free or paid) is recorded with provider, model, tokens and estimated cost.
- If free engines are unavailable and the paid budget is reached, the user sees:
  «موتورهای رایگان الان در دسترس نیستند و سقف بودجهٔ موتور پولی جایگزین هم پر شده است…».
- Known gap: the check-then-call is not a transaction, so concurrent requests can overshoot a limit by
  roughly one per-request reserve each.

## 9. Privacy and Patient Mode

- Unchanged: identifiers (name, code, bed, DOB) are never sent; case text is scrubbed; a last-line leak
  check over the whole outgoing payload refuses the request if anything remains.
- New: Patient Mode is eligible only for providers listed in `AI_PATIENT_APPROVED_PROVIDERS` **and**
  billed (paid tier). Free tiers and `:free` OpenRouter models are never eligible, even if listed. The list
  is empty by default, so Patient Mode is refused until you deliberately approve a provider with which you
  have an appropriate data-processing arrangement. The refusal happens before a conversation row is
  created and before any provider is contacted.
- **Behaviour change:** Patient Mode previously used the Gemini free tier. It now stops with a Persian
  explanation until an approved paid provider is configured.
- Flashcards made from a patient conversation follow the same Patient Mode policy.
- Browser-facing errors no longer contain raw provider messages; details stay in server logs (without
  prompts or patient text).

## 10. Remaining limitations

- No provider has been exercised against a live API from this environment; verify each one (section 6).
- Free-tier terms (Gemini, Groq, OpenRouter free models) may allow the provider to use prompts; Study and
  General Mode questions are sent there by design.
- Tool-calling quality varies across free models; weaker models may search less or cite less well. The
  citation validator still drops any id the model invents.
- Groq tool support is taken from configuration (`GROQ_SUPPORTS_TOOLS`), because Groq's model list does
  not report it; OpenRouter is verified from its model list.
- Optional Anthropic adapter: raw Messages API streaming without the adaptive-thinking / server-fallback
  options the old SDK path used, and the old `user_settings.assistant_patient_model` selector (Settings →
  Claude model) no longer affects the assistant; `ANTHROPIC_MODEL` does.
- Budget concurrency gap (section 8). Cost is an estimate from configured prices and reported tokens.
- `generate-daily-case` and `suggest-chapter-content` still use their own provider logic.
- The provider indicator and fallback notice were verified by type-check/build, not visually in a signed-in
  browser session.

---

## 11. Phase 2 — the whole app on the Multi-Engine

The router now lives in `supabase/functions/_shared/ai/` (Supabase's standard place for code shared
between functions) and is used everywhere the app calls an AI:

| Feature | Function | Engines |
|---|---|---|
| Assistant chat (study / general) | `assistant` | Gemini → Groq → OpenRouter → OpenAI |
| Flashcards from an answer, guideline translation | `assistant` | same |
| Daily case: build, self-check, repair, grade answer, case chat | `generate-daily-case` | same (`llm.ts` keeps its old API) |
| Chapter suggestions (questions / cards / high-yield) | `suggest-chapter-content` | same |
| Dictation (voice → text) | `assistant` | Gemini, then Groq speech-to-text if `GROQ_TRANSCRIBE_MODEL` is set |
| Patient Mode | `assistant` | approved **paid** providers only (unchanged) |

Also in this phase:
- **Request too large** (HTTP 413 / context length, common on Groq's free tier for big prompts) now moves to
  the next engine instead of stopping, with no cooldown, so small requests still use that engine.
- **Repeated transient failures** (timeout / unavailable / 5xx / network): the first one cools the model down
  for 30 s as before; another one within 15 minutes with no success in between (in the same request or an
  earlier one, read from `ai_provider_health.last_error_at` / `last_success_at`) cools it down for **10 minutes**,
  so while Gemini is overloaded each new question goes straight to the next engine instead of waiting ~20 s.
  A success clears the streak.
- When the next target is another model of the same provider, a 5xx moves straight on (that *is* the retry);
  `AI_MAX_PROVIDER_ATTEMPTS` default is now 8.
- Single-shot calls pass the system instruction natively and get a longer per-call timeout (they return only
  when the whole answer is ready); for the daily case each attempt gets about half the remaining budget so a
  fallback still has time.
- `assistant_phase4_multi_engine_actions_migration.sql` (applied) allows `daily_case` and `suggest` in
  `ai_usage_events.action`.
- `suggest-chapter-content` now imports supabase-js from `npm:` (pinned, same version as the other functions)
  instead of esm.sh.
