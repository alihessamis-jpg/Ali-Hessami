# Nephron — notes for Claude

Nephron is a pediatric nephrology workspace (clinical charts, reference tools,
study/Academy, research) used by one clinician, mostly on an **iPad and phone**,
often on unreliable hospital Wi-Fi in Iran. Vite + React 18 + TypeScript
frontend on Vercel; Supabase (Postgres + Auth + RLS + Storage + Deno Edge
Functions) backend. Background: `README.md`, `NEPHRON_HANDOFF.md`, `docs/`.

## Talking to the owner

- The owner is a physician, not a developer. Reply in **Persian**, plain
  language, short steps. Explain *what changed for them in the app*, not code.
- They usually test on the deployed app (Vercel), not locally.

## Commands

```
npm ci            # install
npm run dev       # Vite dev server
npm test          # vitest run (src/**/*.test.ts + supabase/functions/**/tests)
npm run lint      # eslint — must stay at 0 errors (existing warnings are known)
npm run build     # tsc -b && vite build — CI runs lint + build on every PR
```

Run `npm test`, `npm run lint` and `npm run build` before committing.

## Layout

- `src/pages/` — one file per route; `src/components/<area>/` — UI by feature.
- `src/lib/api/*.ts` — all Supabase reads/writes, one module per table/feature
  (row types in snake_case, mapped to camelCase domain types in
  `src/types/domain.ts`). Pages call these; don't query Supabase from components.
- `src/lib/*.ts` — pure clinical/study logic (formulas, dose calc, FSRS, growth,
  workups). Keep it pure and add a `*.test.ts` next to it.
- `src/lib/offlineOutbox.ts`, `offlineCache.ts`, `offlineFetch.ts` — offline
  support: notes/labs written offline are queued on-device and replayed later.
  New rows get their id on the device so replays are idempotent. Preserve this
  when touching those write paths.
- `supabase/functions/` — Edge Functions (Deno): `assistant`,
  `generate-daily-case`, `suggest-chapter-content`, `send-followup-digest`.
  Shared AI code lives in `supabase/functions/_shared/ai/`.
- `db/schema.sql` — base schema. Root-level `*_migration.sql` / topic `.sql`
  files are incremental migrations and content seeds the owner runs by hand in
  the Supabase SQL editor.

## Conventions

- **UI text is Persian** (RTL, Jalali/Shamsi dates via `jalaali-js`); medical
  terms, drug names, lab names and units stay in English. Use the bidi helpers
  in `src/lib/bidiText.ts` for mixed Persian/English strings.
- Every user table has `owner_id` + RLS scoped to `auth.uid()`. New tables must
  do the same; never weaken RLS or expose the service-role key to the browser.
- New migrations: a new root-level `<feature>_migration.sql` with a header
  comment saying what it does, written to be **idempotent**
  (`if not exists`, `create or replace`). Don't edit old migrations. Tell the
  owner they must run it in the SQL editor.
- Patient images/files go to the private `imaging` Storage bucket, compressed
  on the device before upload, read back with signed URLs.
- Mobile first: check layouts at phone and iPad widths; touch targets ≥ 44px.
- Commits: conventional style, e.g. `feat(patient): …`, `fix(reader): …`.

## Clinical safety

- Never invent or "fill in" drug doses, reference ranges or guideline content.
  Reference/Academy content is entered and verified by the clinician; if code
  needs medical data that isn't in the repo, ask.
- Formulas (eGFR Schwartz, BSA, dose calc, etc.) must stay covered by tests;
  change them only with a test showing the expected clinical values.

## AI assistant (Edge Functions)

- Multi-engine router: Gemini → Groq → OpenRouter → OpenAI (Anthropic optional),
  configured only through Supabase Edge Function secrets (`GEMINI_API_KEY`,
  `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `AI_PROVIDER_ORDER`, …). See
  `docs/ai-multi-engine.md` and `docs/daily-case.md`.
- **Patient data privacy is the hard rule**: patient-mode content is
  de-identified and scrubbed before it leaves the function, and is sent only to
  providers allowed by `privacyPolicy.ts`. Never bypass or loosen this, never
  log raw patient text, never put API keys in code or the frontend.
- The browser cannot reach Google AI directly from Iran; AI calls must go
  through the Edge Functions (which run outside Iran), never from the client.
