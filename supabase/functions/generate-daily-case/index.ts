/* eslint-disable @typescript-eslint/no-explicit-any -- Deno edge function; untyped JSON from Supabase / model APIs (deno-lint-ignore marks the same spots) */
// generate-daily-case — Daily Case Challenge (Today → «کیس روز»).
// AI calls go through the Nephron AI Multi-Engine (llm.ts → _shared/ai):
// Gemini first, then Groq / OpenRouter / OpenAI on rate limits and outages.
//
// Builds one board-level pediatric nephrology case per day from the user's
// OWN library (library_chunks of Pediatric Nephrology 8e, Fogo atlas, Rose,
// Nelson, Handbook of Kidney Transplantation, KDIGO / AAP guidelines) plus
// Harriet Lane drug monographs (drug_reference), with [S#] citations that
// map to real passages and pages. Atlas/chapter figures are linked, never
// generated.
//
// POST JSON
//   { action: 'cron' }                                   x-case-secret only: today's case for every user with a library
//   { action: 'generate', kind?: 'daily'|'manual', topicSlug? }  -> { caseId, status }   (runs in the background)
//   { action: 'feedback', caseId, stageIndex, answer, choice? } -> { score 0–10, correct[], missed[], comment, gradedBy }
//   { action: 'chat', caseId, revealedThrough, question, history? } -> { answer }
//   { action: 'step', caseId, ownerId }                    x-case-secret only: run the next pipeline phase (internal)
//
// Auth: a user JWT (Authorization: Bearer …), or the shared secret header
// x-case-secret == Vault secret 'daily_case_secret', checked by
// check_daily_case_secret() (cron; body.ownerId selects the user for
// non-cron actions). Deployed with verify_jwt = false because the cron call
// carries no JWT; the JWT is verified here instead. All queries run with the
// service role and an explicit owner filter.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4'
import { callJson, callJsonPlan, callText, LlmError, PROVIDER } from './llm.ts'
import { FEEDBACK_SCHEMA, STAGE_KEYS, type CaseJson } from './caseSchema.ts'
import {
  backoffMs,
  errorText,
  leanify,
  MAX_ATTEMPTS,
  runPhase,
  type CaseStore,
  type PipelineDeps,
  type CallJson,
  type Planner,
  type SourceEntry,
  type Topic,
  type Work,
} from './pipeline.ts'
import { GROQ_LIMITS, type LeanLimits } from './leanPrompt.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
// Per-invocation model budget: the edge wall-clock limit is 150 s on the free
// plan (400 s on paid; raise DAILY_CASE_PHASE_MS there).
const PHASE_BUDGET_MS = Number(Deno.env.get('DAILY_CASE_PHASE_MS') ?? 138_000)
// The wall-clock limit applies to the WORKER, not to one request: a chained
// phase is usually served by the same warm worker and inherits whatever is
// left of its life. Budget against time since boot, never against this
// request's start, or the model call is killed mid-flight and the row is left
// stuck on 'generating' with no error (the worker dies before any catch runs).
const WALL_CLOCK_MS = Number(Deno.env.get('DAILY_CASE_WALL_MS') ?? 150_000)
const WALL_SAFETY_MS = 12_000 // room to persist the row and chain the next phase
const BOOT_AT = Date.now() // module eval happens once per worker boot
// Groq's tokens-per-minute cap (on_demand: 8000). Raise for a paid Dev tier.
const GROQ_TPM = Number(Deno.env.get('GROQ_TPM_LIMIT') ?? GROQ_LIMITS.tpm)
const LEAN_LIMITS: LeanLimits = {
  tpm: GROQ_TPM,
  inputCap: Math.min(Number(Deno.env.get('GROQ_LEAN_INPUT_TOKENS') ?? GROQ_LIMITS.inputCap), GROQ_TPM - GROQ_LIMITS.minOutput),
  minOutput: GROQ_LIMITS.minOutput,
}

/** Milliseconds this worker can still safely spend before it is reaped. */
function remainingWallMs() {
  return WALL_CLOCK_MS - (Date.now() - BOOT_AT) - WALL_SAFETY_MS
}

// deno-lint-ignore no-explicit-any
type Any = any

// ------------------------------------------------------------------ http helpers
function cors(): HeadersInit {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-case-secret',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  }
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(), 'Content-Type': 'application/json' } })
}
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s)

export function tehranDate(d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
}

// ------------------------------------------------------------------ sources
const stripHeading = (h: string | null | undefined) =>
  String(h ?? '').replace(/\{#[^}]*\}/g, '').replace(/^#+\s*/, '').trim()

function pagesOf(from: number | null, to: number | null, text: string): string {
  const marks = [...text.matchAll(/\{p\.(\d+)\}/g)].map((m) => Number(m[1]))
  const lo = marks.length ? Math.min(...marks) : from
  const hi = marks.length ? Math.max(...marks) : to
  if (lo == null && hi == null) return ''
  return lo != null && hi != null && hi !== lo ? `pp. ${lo}–${hi}` : `p. ${lo ?? hi}`
}

async function retrieve(db: SupabaseClient, owner: string, topic: Topic) {
  const sources: SourceEntry[] = []
  const seen = new Set<string>()
  let n = 0
  const nextId = () => `S${++n}`

  const { data: guidelineBooks } = await db.from('library_books').select('slug').eq('owner_id', owner).eq('kind', 'guideline')
  const guidelineSlugs = (guidelineBooks ?? []).map((b: Any) => b.slug).filter(Boolean)

  // Short queries work far better than long AND-queries on library_chunks.
  const queries: { q: string; books: string[] | null; k: number }[] = []
  for (const t of topic.search_terms) queries.push({ q: t, books: null, k: 5 })
  for (const t of topic.search_terms.slice(0, 2)) if (guidelineSlugs.length) queries.push({ q: t, books: guidelineSlugs, k: 3 })
  queries.push({ q: topic.search_terms[0], books: ['renal-pathology-atlas'], k: 2 })

  const results = await Promise.all(
    queries.map(async (qq) => {
      const { data, error } = await db.rpc('case_search_library', { q: qq.q, p_owner: owner, p_books: qq.books, k: qq.k })
      if (error) console.error('[daily-case] search', qq.q, error.message)
      let rows = (data ?? []) as Any[]
      // fall back to the first two words when a multi-word term finds nothing
      if (!rows.length && qq.q.split(/\s+/).length > 2) {
        const { data: d2 } = await db.rpc('case_search_library', { q: qq.q.split(/\s+/).slice(0, 2).join(' '), p_owner: owner, p_books: qq.books, k: qq.k })
        rows = (d2 ?? []) as Any[]
      }
      return rows
    }),
  )
  // round-robin over queries so every term contributes
  const MAX_CHUNKS = 18
  const chapterIds = new Set<string>()
  for (let r = 0; sources.length < MAX_CHUNKS && results.some((rs) => rs.length > r); r++) {
    for (const rs of results) {
      const row = rs[r]
      if (!row || sources.length >= MAX_CHUNKS) continue
      const key = `${row.chapter_id}|${row.part_number ?? 0}|${row.section_idx}`
      if (seen.has(row.chunk_id) || seen.has(key)) continue
      seen.add(row.chunk_id)
      seen.add(key)
      chapterIds.add(row.chapter_id)
      const content = String(row.content)
      const pages = pagesOf(row.page_from, row.page_to, content)
      const heading = stripHeading(row.heading)
      const isGuideline = row.book_kind === 'guideline'
      sources.push({
        id: nextId(),
        kind: isGuideline ? 'guideline' : 'lib',
        book: row.book_title,
        label: `${row.book_title} · ${isGuideline ? '' : `Ch. ${row.chapter_number} — `}${row.chapter_title}${pages ? ` · ${pages}` : ''}`,
        heading,
        chapterId: row.chapter_id,
        anchor: row.anchor,
        pages,
        text: content.replace(/\{p\.(\d+)\}/g, '[p.$1]').slice(0, 1800),
      })
    }
  }

  // Harriet Lane monographs for the management stage
  const missingDrugs: string[] = []
  for (const drug of topic.drugs) {
    const { data } = await db
      .from('drug_reference')
      .select('id, medication, source, source_chapter, source_pages, monograph, pediatric_dose, max_dose, adjusted_dose, renal_notes')
      .eq('owner_id', owner)
      .or(`medication.ilike.%${drug.replace(/[,()]/g, ' ')}%,trade_names.ilike.%${drug.replace(/[,()]/g, ' ')}%`)
      .limit(1)
    const r = (data ?? [])[0] as Any
    if (!r) {
      missingDrugs.push(drug)
      continue
    }
    const mono = String(r.monograph ?? r.pediatric_dose ?? '').replace(/\{p\.(\d+)\}/g, '[p.$1]')
    const text = [
      mono.slice(0, 2600),
      r.max_dose ? `Max dose: ${r.max_dose}` : '',
      r.adjusted_dose ? `KIDNEY FAILURE (Ch. 31): ${String(r.adjusted_dose).slice(0, 900)}` : '',
      r.renal_notes ? `Renal remarks: ${String(r.renal_notes).slice(0, 500)}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    sources.push({
      id: nextId(),
      kind: 'drug',
      book: r.source ?? 'Harriet Lane Handbook 23e',
      label: `Harriet Lane Handbook 23e · ${r.medication} · ${r.source_chapter ?? 'Ch. 30'}${r.source_pages ? ` · ${r.source_pages}` : ''}`,
      heading: r.medication,
      chapterId: null,
      anchor: null,
      pages: r.source_pages ?? '',
      text,
    })
  }

  // Figures: atlas (Fogo & Kashgarian) + figures of the retrieved chapters
  const { data: atlasChapters } = await db
    .from('library_chapters')
    .select('id, library_books!inner(slug)')
    .eq('owner_id', owner)
    .eq('library_books.slug', 'renal-pathology-atlas')
  const figChapterIds = [...new Set([...((atlasChapters ?? []) as Any[]).map((c) => c.id as string), ...chapterIds])]
  const { data: figRows } = figChapterIds.length
    ? await db
        .from('library_chapter_figures')
        .select('figure_key, storage_path, caption, chapter_id, library_chapters(chapter_number, title, library_books(title))')
        .eq('owner_id', owner)
        .in('chapter_id', figChapterIds)
        .limit(150)
    : { data: [] }
  const figures: SourceEntry[] = ((figRows ?? []) as Any[])
    .filter((f) => /شکل|fig/i.test(String(f.caption ?? f.figure_key)))
    .slice(0, 60)
    .map((f, i) => ({
      id: `F${i + 1}`,
      kind: 'figure' as const,
      book: f.library_chapters?.library_books?.title ?? '',
      label: `${f.library_chapters?.library_books?.title ?? ''} · Ch. ${f.library_chapters?.chapter_number} — ${f.library_chapters?.title} · ${f.caption ?? f.figure_key}`,
      heading: f.caption ?? f.figure_key,
      chapterId: f.chapter_id,
      anchor: f.figure_key,
      pages: '',
      text: '',
      storagePath: f.storage_path,
      caption: f.caption ?? f.figure_key,
    }))

  return { sources, figures, missingDrugs }
}

// ------------------------------------------------------------------ topic + difficulty
const LEVELS = ['moderate', 'hard', 'board-killer'] as const
const SEEDS = [
  'neonate in the NICU',
  'infant under 1 year',
  'toddler 1–3 years',
  'preschool child 3–6 years',
  'school-age child 6–11 years',
  'adolescent 12–17 years',
]

async function pickTopic(db: SupabaseClient, owner: string, slug?: string): Promise<Topic> {
  const { count } = await db.from('case_topics').select('id', { count: 'exact', head: true }).eq('owner_id', owner)
  if (!count) {
    const { error } = await db.rpc('seed_case_topics', { p_owner: owner })
    if (error) throw new Error(`seed_case_topics: ${error.message}`)
  }
  const { data: topics, error } = await db.from('case_topics').select('*').eq('owner_id', owner).eq('active', true)
  if (error) throw error
  if (!topics?.length) throw new Error('no case topics')
  if (slug) {
    const t = topics.find((x: Any) => x.slug === slug)
    if (t) return t as Topic
  }
  // performance per topic (completed attempts)
  const { data: perf } = await db
    .from('case_attempts')
    .select('score, daily_cases!inner(topic_id, owner_id)')
    .eq('user_id', owner)
    .not('score', 'is', null)
  const byTopic = new Map<string, number[]>()
  for (const p of (perf ?? []) as Any[]) {
    const tid = p.daily_cases?.topic_id
    if (!tid) continue
    if (!byTopic.has(tid)) byTopic.set(tid, [])
    byTopic.get(tid)!.push(p.score)
  }
  const now = Date.now()
  const scored = (topics as Topic[]).map((t) => {
    const days = t.last_used_at ? (now - new Date(t.last_used_at).getTime()) / 86_400_000 : 120
    const s = byTopic.get(t.id)
    const avg = s?.length ? s.reduce((a, b) => a + b, 0) / s.length : null
    // staleness (capped) + weakness; a topic used in the last 10 days is held back
    const priority = Math.min(days, 120) + (avg == null ? 20 : (100 - avg) * 0.6) - (days < 10 ? 200 : 0) + Math.random() * 8
    return { t, priority }
  })
  scored.sort((a, b) => b.priority - a.priority)
  return scored[0].t
}

async function pickDifficulty(db: SupabaseClient, owner: string): Promise<(typeof LEVELS)[number]> {
  const { data: last } = await db
    .from('daily_cases')
    .select('difficulty')
    .eq('owner_id', owner)
    .eq('status', 'ready')
    .order('created_at', { ascending: false })
    .limit(1)
  const current = (last?.[0]?.difficulty as (typeof LEVELS)[number]) ?? 'hard'
  const { data: att } = await db
    .from('case_attempts')
    .select('score')
    .eq('user_id', owner)
    .not('score', 'is', null)
    .order('completed_at', { ascending: false })
    .limit(5)
  const scores = (att ?? []).map((a: Any) => a.score as number)
  if (scores.length < 3) return current
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length
  const i = LEVELS.indexOf(current)
  if (avg >= 85) return LEVELS[Math.min(i + 1, 2)]
  if (avg < 55) return LEVELS[Math.max(i - 1, 0)]
  return current
}

// ------------------------------------------------------------------ generation pipeline
// The edge wall-clock limit (150 s on the free plan) is too short for
// generate + self-check + repair in one invocation, so each phase is its own
// invocation with ONE model call, chained by the function calling itself
// (x-case-secret). Progress lives on the row: phase, phase_at, work (the
// retrieved sources and validator errors; cleared when the case is ready).
//
// A whole case is also too much OUTPUT for one worker (10–15 k tokens at
// flash speeds runs past 150 s), so generation itself is two phases: the
// first four stages, then the last three plus the closing fields.
//
//   retrieve → generate → [fill] → generate2 → [fill] → check → [repair] → ready
//
// The phases themselves (repairs, retries, backoff) live in pipeline.ts; this
// file supplies the Supabase-backed store and the self-chaining.
//
// Provider errors do not fail the case: the row stays 'generating' with
// next_attempt_at set, and the every-minute cron daily_case_resume_stalled()
// (daily_case_resilience_migration.sql) starts the phase again when it is
// due. That cron also fails rows that outlive their cap (3 h for the daily
// case, 40 min for an extra one).

/** A 'generating' row whose phase has not moved for this long was killed. */
const STALE_MS = 6 * 60_000

function rowIsStale(r: { status: string; phase_at: string | null; created_at: string; next_attempt_at?: string | null }, now = Date.now()) {
  if (r.status !== 'generating') return false
  // waiting out a backoff is not stale
  if (r.next_attempt_at && Date.parse(r.next_attempt_at) > now - STALE_MS) return false
  const last = Math.max(Date.parse(r.phase_at ?? r.created_at), r.next_attempt_at ? Date.parse(r.next_attempt_at) : 0)
  return now - last > STALE_MS
}

/** Retrieval (no model call) — then hands over to the 'generate' phase. */
async function prepareCase(db: SupabaseClient, owner: string, caseId: string, topic: Topic, difficulty: string) {
  const { sources, figures, missingDrugs } = await retrieve(db, owner, topic)
  if (sources.filter((s) => s.kind !== 'drug').length < 3) throw new Error(`too few library passages found for ${topic.name}`)
  const { data: prev } = await db
    .from('daily_cases')
    .select('title, case_json->>final_diagnosis')
    .eq('owner_id', owner)
    .eq('topic_id', topic.id)
    .eq('status', 'ready')
    .order('created_at', { ascending: false })
    .limit(8)
  const work: Work = {
    topic,
    difficulty,
    seed: SEEDS[Math.floor(Math.random() * SEEDS.length)],
    avoid: ((prev ?? []) as Any[]).map((p) => `${p.title} → ${p.final_diagnosis ?? ''}`),
    sources,
    figures,
    missingDrugs,
    attempt: 0,
    errs: [],
  }
  await supabaseStore(db).setPhase(caseId, 'generate', work)
  await chainSafely(caseId, owner)
}

function supabaseStore(db: SupabaseClient): CaseStore {
  return {
    async load(caseId, owner) {
      const { data, error } = await db.from('daily_cases').select('status, phase, work, next_attempt_at').eq('id', caseId).eq('owner_id', owner).maybeSingle()
      if (error) throw error
      return data ? { status: data.status, phase: data.phase, work: data.work, nextAttemptAt: data.next_attempt_at } : null
    },
    async setPhase(caseId, phase, work, opts) {
      // 'generating' only: a row that has already failed or gone ready must
      // never be pulled back into the pipeline by a late-arriving update.
      const patch: Record<string, unknown> = {
        phase,
        phase_at: new Date().toISOString(),
        work,
        next_attempt_at: opts?.nextAttemptAt ? new Date(opts.nextAttemptAt).toISOString() : null,
      }
      if (opts?.note !== undefined) patch.error = opts.note
      const { error } = await db.from('daily_cases').update(patch).eq('id', caseId).eq('status', 'generating')
      if (error) throw error
    },
    async finalize(owner, caseId, w, c, sources) {
      const selfCheck = w.check || w.citationRepairs?.length ? { ...(w.check ?? {}), ...(w.citationRepairs?.length ? { citationRepairs: w.citationRepairs } : {}) } : null
      const { error } = await db
        .from('daily_cases')
        .update({ status: 'ready', error: null, title: c.title, case_json: c, sources, self_check: selfCheck, model: w.model ?? null, work: null, phase: null, next_attempt_at: null })
        .eq('id', caseId)
        .eq('owner_id', owner)
      if (error) throw error
      await db.from('case_topics').update({ last_used_at: new Date().toISOString() }).eq('id', w.topic.id)
    },
  }
}

function pipelineDeps(db: SupabaseClient): PipelineDeps {
  return {
    store: supabaseStore(db),
    // T only appears in the result, so TS cannot unify the two generic signatures by itself
    callJson: ((plan: Planner<unknown>, opts: { maxTokens: number; deadline: number }) => callJsonPlan(plan, opts)) as CallJson,
    chain: chainSafely,
    now: () => Date.now(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    remainingWallMs,
    phaseBudgetMs: PHASE_BUDGET_MS,
    leanLimits: LEAN_LIMITS,
    log: (...a) => console.log('[daily-case]', ...a),
  }
}

/** Starts the next phase in a fresh invocation (returns once it is accepted). */
async function chain(caseId: string, owner: string) {
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
  const { data: secret } = await db.rpc('get_daily_case_secret')
  const res = await fetch(`${SUPABASE_URL}/functions/v1/generate-daily-case`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-case-secret': String(secret ?? ''), Authorization: `Bearer ${SERVICE_ROLE_KEY}` },
    body: JSON.stringify({ action: 'step', caseId, ownerId: owner }),
  })
  if (!res.ok) throw new Error(`could not start next phase (${res.status}): ${(await res.text()).slice(0, 200)}`)
}

/**
 * The row already holds the next phase, so a failed hand-over is not fatal:
 * the resume cron restarts any row whose phase_at is 3 min old.
 */
async function chainSafely(caseId: string, owner: string) {
  try {
    await chain(caseId, owner)
  } catch (e) {
    console.error('[daily-case] chain failed — the resume cron will pick it up', caseId, (e as Error).message)
  }
}

async function failCase(db: SupabaseClient, caseId: string, e: unknown) {
  const msg = errorText(e)
  console.error('[daily-case] failed', caseId, msg)
  // only a row still in flight — never clobber one that just went ready
  await db
    .from('daily_cases')
    .update({ status: 'failed', error: msg.slice(0, 1000), work: null, phase: null, next_attempt_at: null })
    .eq('id', caseId)
    .eq('status', 'generating')
}

/**
 * This worker is about to be reaped mid-phase. Unless the row has moved on
 * since this invocation started (a handoff or the next phase is running
 * elsewhere), count it as a timed-out attempt: shrink the prompt and leave the
 * row for the resume cron after a backoff. Only the last attempt fails it.
 */
async function failIfAbandoned(db: SupabaseClient, caseId: string, what: string, since: number) {
  const { data } = await db.from('daily_cases').select('status, phase, phase_at, work').eq('id', caseId).maybeSingle()
  if (!data || data.status !== 'generating') return
  if (data.phase_at && new Date(data.phase_at).getTime() > since) return
  const msg = `ساخت کیس در مرحلهٔ ${what} به سقف زمانی سرور خورد`
  const w = data.work as Work | null
  if (!w || !data.phase) return failCase(db, caseId, new Error(msg))
  // the in-flight attempt was counted in memory only; count it here
  w.attempt = (w.attempt ?? 0) + 1
  if (w.attempt >= MAX_ATTEMPTS) return failCase(db, caseId, new Error(`${msg} (پس از ${MAX_ATTEMPTS} تلاش)`))
  leanify(w)
  w.lastError = msg
  await supabaseStore(db).setPhase(caseId, data.phase, w, { nextAttemptAt: Date.now() + backoffMs(w.attempt), note: msg })
}

/**
 * Runs `job` as background work with a guard that fires just before the worker
 * hits its wall-clock limit. Without it a reaped worker leaves the row on
 * 'generating' forever: the kill is external, so no catch block ever runs and
 * no error is recorded — the card then polls a dead row indefinitely.
 */
function background(db: SupabaseClient, caseId: string, what: string, job: Promise<unknown>) {
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime
  const since = Date.now()
  let settled = false
  const guard = new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (settled) return resolve()
      console.error('[daily-case] wall-clock guard fired during', what, caseId)
      failIfAbandoned(db, caseId, what, since)
        .catch(() => {})
        .finally(() => resolve())
    }, Math.max(1_000, remainingWallMs()))
    job.finally(() => {
      settled = true
      clearTimeout(timer)
      resolve()
    })
  })
  const done = Promise.allSettled([job, guard])
  if (rt?.waitUntil) rt.waitUntil(done)
}

/** Creates the placeholder row and starts the pipeline in the background. Returns the row id. */
async function startGeneration(db: SupabaseClient, owner: string, kind: 'daily' | 'manual', slug?: string): Promise<{ caseId: string; status: string }> {
  const date = tehranDate()
  if (kind === 'daily') {
    // Failed rows stay in the table as a log; only a live one blocks a new start.
    const { data: existing } = await db
      .from('daily_cases')
      .select('id, status, phase_at, created_at, next_attempt_at')
      .eq('owner_id', owner)
      .eq('kind', 'daily')
      .eq('case_date', date)
      .neq('status', 'failed')
      .maybeSingle()
    if (existing) {
      if (!rowIsStale(existing)) return { caseId: existing.id, status: existing.status }
      await failCase(db, existing.id, new Error('ساخت کیس روی سرور نیمه‌کاره ماند؛ دوباره شروع شد.'))
    }
  }
  const topic = await pickTopic(db, owner, slug)
  const difficulty = await pickDifficulty(db, owner)
  const { data: row, error } = await db
    .from('daily_cases')
    .insert({ owner_id: owner, case_date: date, kind, topic_id: topic.id, difficulty, status: 'generating', title: topic.name, phase_at: new Date().toISOString() })
    .select('id')
    .single()
  if (error) {
    // two requests raced for today's daily case — return the winner
    if (kind === 'daily' && error.code === '23505') {
      const { data: w } = await db.from('daily_cases').select('id, status').eq('owner_id', owner).eq('kind', 'daily').eq('case_date', date).neq('status', 'failed').single()
      return { caseId: w!.id, status: w!.status }
    }
    throw error
  }
  background(db, row.id, 'retrieval', prepareCase(db, owner, row.id, topic, difficulty).catch((e) => failCase(db, row.id, e)))
  return { caseId: row.id, status: 'generating' }
}

// ------------------------------------------------------------------ feedback
const FEEDBACK_SYSTEM = `You grade a pediatric nephrology fellow's answer to one stage of a board-style case. Grade ONLY against the rubric and the model answer given (they are already source-checked); do not add facts of your own. Score 0–10 (10 = every rubric point, clearly reasoned; partial credit for partial points; 0 = blank/wrong). correct = rubric points the answer covered (short, Persian with English terms); missed = rubric points it missed or got wrong; comment = 1–2 encouraging, specific sentences in Persian. Accept synonyms, abbreviations and Persian/English mixtures.`

function rubricFallback(answer: string, rubric: string[]) {
  const a = answer.toLowerCase()
  const correct: string[] = []
  const missed: string[] = []
  for (const r of rubric) {
    const words = (r.toLowerCase().match(/[a-z0-9][a-z0-9\-/+]{2,}/g) ?? []).filter((w) => !['and', 'the', 'with', 'for'].includes(w))
    const hit = words.length ? words.filter((w) => a.includes(w)).length / words.length >= 0.5 : false
    ;(hit ? correct : missed).push(r)
  }
  return { score: rubric.length ? Math.round((10 * correct.length) / rubric.length) : 0, correct, missed }
}

async function handleFeedback(db: SupabaseClient, owner: string, body: Any) {
  if (!isUuid(body.caseId)) return json({ error: 'caseId required' }, 400)
  const i = Number(body.stageIndex)
  const { data: row } = await db.from('daily_cases').select('case_json').eq('id', body.caseId).eq('owner_id', owner).maybeSingle()
  if (!row) return json({ error: 'case not found' }, 404)
  const c = row.case_json as CaseJson
  const stage = c.stages?.[i]
  if (!stage) return json({ error: 'bad stageIndex' }, 400)
  const q = stage.question
  if (q.type === 'mcq') {
    const choice = Number(body.choice)
    const ok = choice === q.correct_option
    return json({
      score: ok ? 10 : 0,
      correct: ok ? [q.options[q.correct_option]] : [],
      missed: ok ? [] : [q.options[q.correct_option]],
      comment: ok ? 'پاسخ درست.' : `پاسخ درست: ${q.options[q.correct_option]}`,
      gradedBy: 'key',
    })
  }
  const answer = String(body.answer ?? '').trim().slice(0, 4000)
  if (!answer) return json({ score: 0, correct: [], missed: q.rubric, comment: 'پاسخی ثبت نشد.', gradedBy: 'key' })
  const context = c.stages
    .slice(0, i + 1)
    .map((s) => `## ${s.title}\n${s.content}${s.labs.length ? '\n' + s.labs.map((l) => `${l.test}: ${l.value} ${l.unit}`).join('; ') : ''}`)
    .join('\n\n')
  try {
    const r = await callJson<{ score: number; correct: string[]; missed: string[]; comment: string }>(
      FEEDBACK_SYSTEM,
      `CASE SO FAR:\n${context}\n\nQUESTION: ${q.prompt}\n\nRUBRIC:\n- ${q.rubric.join('\n- ')}\n\nMODEL ANSWER:\n${q.model_answer}\n\nFELLOW'S ANSWER:\n${answer}`,
      FEEDBACK_SCHEMA,
      { maxTokens: 2000, deadline: Date.now() + 60_000, effort: 'low' },
    )
    const v = r.value
    return json({ score: Math.max(0, Math.min(10, Math.round(v.score))), correct: v.correct ?? [], missed: v.missed ?? [], comment: v.comment ?? '', gradedBy: 'ai' })
  } catch (e) {
    console.error('[daily-case] feedback fallback', e)
    const fb = rubricFallback(answer, q.rubric)
    return json({ ...fb, comment: 'تصحیح خودکار با کلیدواژه‌ها انجام شد (هوش مصنوعی در دسترس نبود).', gradedBy: 'fallback' })
  }
}

// ------------------------------------------------------------------ chat with the case
const CHAT_SYSTEM = `You are the attending presenting a teaching case. The fellow asks about the patient. Answer ONLY from the CASE DATA REVEALED SO FAR below — never invent findings, never use outside knowledge about this patient, never name or hint at the diagnosis, and never give away answers to questions not yet answered. If the requested information is not in the revealed data, say exactly: «در داده‌های فعلی کیس ذکر نشده — شاید در مراحل بعد بیاید.» Keep answers to 1–3 sentences, Persian with English medical terms.`

async function handleChat(db: SupabaseClient, owner: string, body: Any) {
  if (!isUuid(body.caseId)) return json({ error: 'caseId required' }, 400)
  const question = String(body.question ?? '').trim().slice(0, 1000)
  if (!question) return json({ error: 'question required' }, 400)
  const upto = Math.max(0, Math.min(STAGE_KEYS.length - 1, Number(body.revealedThrough) || 0))
  const answeredThrough = Math.min(upto, Number(body.answeredThrough ?? upto - 1))
  const { data: row } = await db.from('daily_cases').select('case_json').eq('id', body.caseId).eq('owner_id', owner).maybeSingle()
  if (!row) return json({ error: 'case not found' }, 404)
  const c = row.case_json as CaseJson
  const revealed = c.stages
    .slice(0, upto + 1)
    .map(
      (s, i) =>
        `## ${s.title}\n${s.content}${s.labs.length ? '\n' + s.labs.map((l) => `${l.panel} · ${l.test}: ${l.value} ${l.unit} (ref ${l.ref_range})`).join('\n') : ''}${
          i <= answeredThrough ? `\n(discussed answer: ${s.question.model_answer})` : ''
        }`,
    )
    .join('\n\n')
  const pending = c.stages.slice(upto + 1).map((s) => s.title)
  const history = Array.isArray(body.history)
    ? (body.history as Any[]).slice(-6).map((h) => `${h.role === 'user' ? 'FELLOW' : 'ATTENDING'}: ${String(h.text).slice(0, 600)}`).join('\n')
    : ''
  try {
    const answer = await callText(
      CHAT_SYSTEM,
      `PATIENT: ${c.patient.age}, ${c.patient.sex}, ${c.patient.weight_kg} kg, ${c.patient.height_cm} cm\n\nCASE DATA REVEALED SO FAR:\n${revealed}\n\nSTAGES NOT YET OPENED: ${pending.join(', ') || 'none'}\n\n${history ? `CONVERSATION:\n${history}\n\n` : ''}FELLOW: ${question}`,
      { maxTokens: 800, deadline: Date.now() + 45_000 },
    )
    return json({ answer })
  } catch (e) {
    const quota = e instanceof LlmError && e.status === 429
    if (!(e instanceof LlmError)) console.error('[daily-case] chat failed', e)
    return json({ error: quota ? 'سهمیهٔ همهٔ موتورهای هوش مصنوعی فعلاً پر است؛ کمی بعد دوباره بپرس.' : e instanceof LlmError ? e.message : 'خطای داخلی سرور؛ دوباره امتحان کنید.' }, 502)
  }
}

// ------------------------------------------------------------------ entry
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors() })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)
  if (!PROVIDER) return json({ error: 'هیچ کلید هوش مصنوعی تنظیم نشده (GEMINI_API_KEY یا GROQ_API_KEY …).' }, 500)

  let body: Any
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }
  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })

  // ---- who is asking
  let owner: string | null = null
  const secret = req.headers.get('x-case-secret')
  let viaSecret = false
  if (secret) {
    const { data: ok } = await db.rpc('check_daily_case_secret', { s: secret })
    viaSecret = ok === true
    if (!viaSecret) return json({ error: 'bad secret' }, 403)
  }
  if (viaSecret) {
    owner = isUuid(body.ownerId) ? body.ownerId : null
  } else {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!token) return json({ error: 'Missing Authorization header' }, 401)
    const { data } = await db.auth.getUser(token)
    if (!data.user) return json({ error: 'Not authenticated' }, 401)
    owner = data.user.id
  }

  try {
    if (body.action === 'cron') {
      if (!viaSecret) return json({ error: 'forbidden' }, 403)
      const { data: owners } = await db.from('library_books').select('owner_id')
      const ids = [...new Set(((owners ?? []) as Any[]).map((o) => o.owner_id))]
      const out = []
      for (const id of ids) {
        try {
          out.push({ owner: id, ...(await startGeneration(db, id, 'daily')) })
        } catch (e) {
          out.push({ owner: id, error: String((e as Error).message) })
        }
      }
      return json({ date: tehranDate(), results: out })
    }
    if (!owner) return json({ error: 'ownerId required with the secret header' }, 400)
    if (body.action === 'step') {
      if (!viaSecret || !isUuid(body.caseId)) return json({ error: 'forbidden' }, 403)
      const caseId = body.caseId as string
      background(db, caseId, 'generation', runPhase(pipelineDeps(db), owner, caseId).catch((e) => failCase(db, caseId, e)))
      return json({ accepted: true }, 202)
    }
    if (body.action === 'generate') {
      const kind = body.kind === 'manual' ? 'manual' : 'daily'
      return json(await startGeneration(db, owner, kind, typeof body.topicSlug === 'string' ? body.topicSlug : undefined))
    }
    if (body.action === 'feedback') return await handleFeedback(db, owner, body)
    if (body.action === 'chat') return await handleChat(db, owner, body)
    return json({ error: 'unknown action' }, 400)
  } catch (e) {
    console.error('[daily-case] error', e)
    return json({ error: String((e as Error)?.message ?? e) }, 500)
  }
})
