// The generation pipeline of generate-daily-case: one model call per phase,
// with every side effect (database, model, chaining, clock) injected so the
// whole flow can be replayed in tests with a mocked model (see
// tests/pipeline.test.ts). index.ts wires the real Supabase / AI deps in.
//
//   retrieve → generate → [fill] → generate2 → [fill] → check → [repair] → ready
//
// Failure policy
// - Structural faults are repaired, not rejected: stages are re-ordered,
//   extras dropped, and only a missing stage is re-asked (phase 'fill').
//   Citations to ids that were never in SOURCES are removed; a claim left
//   with none is marked «منبع در Nephron یافت نشد». Only a case with no valid
//   citation at all is rejected.
// - Each logical phase gets MAX_ATTEMPTS model calls. Validation errors retry
//   at once with the errors as feedback; provider errors (429 quota / 503
//   outage / 504 timeout) keep the row 'generating' and set next_attempt_at
//   1, 5, 15 minutes out. The database cron daily_case_resume_stalled() picks
//   the row up when that time has passed.
// - A 429 after which every engine is cooling down (a spent daily quota)
//   waits until the first engine is back — for Gemini's daily quota that is
//   midnight Pacific — instead of burning attempts 1, 5 and 15 minutes later.
//
// Engines with a small tokens-per-minute budget (Groq) get a lean prompt that
// writes one or two stages per call (leanPrompt.ts); the half is assembled
// over several phases, 60 s apart, in work.partial.

import { LlmError, type JsonPlan } from '../_shared/ai/simpleCalls.ts'
import { nextPacificMidnight } from '../_shared/ai/quotaReset.ts'
import {
  compactSoFar,
  citedSoFar,
  GROQ_LIMITS,
  isLeanEngine,
  LEAN_SPACING_MS,
  leanPlan,
  nextChunk,
  type EngineInfo,
  type LeanLimits,
  type LeanMeta,
} from './leanPrompt.ts'
import {
  CASE_PART1_SCHEMA,
  CASE_PART2_SCHEMA,
  CASE_SCHEMA,
  NOT_FOUND_FA,
  PART1_KEYS,
  PART2_KEYS,
  SELF_CHECK_SCHEMA,
  STAGE_KEYS,
  citedIds,
  fillSchema,
  mergeParts,
  partSchema,
  normalizeStages,
  repairCitations,
  validateCase,
  validatePart1,
  type CaseJson,
  type CasePart1,
  type CasePart2,
  type CaseStage,
  type SelfCheck,
  type StageKey,
} from './caseSchema.ts'

// ------------------------------------------------------------------ types
export interface SourceEntry {
  id: string
  kind: 'lib' | 'guideline' | 'drug' | 'figure'
  label: string
  book: string
  heading: string
  chapterId: string | null
  anchor: string | null
  pages: string
  text: string
  storagePath?: string
  caption?: string
}

export interface Topic {
  id: string
  slug: string
  name: string
  category: string
  search_terms: string[]
  drugs: string[]
  last_used_at: string | null
}

export type Phase = 'generate' | 'generate2' | 'fill' | 'check' | 'repair'
type GenPhase = 'generate' | 'generate2'

export interface Work {
  topic: Topic
  difficulty: string
  seed: string
  avoid: string[]
  sources: SourceEntry[]
  figures: SourceEntry[]
  missingDrugs: string[]
  /** model calls spent on the current logical phase (fill counts toward its parent) */
  attempt: number
  errs: string[]
  /** consecutive times this phase was handed to a new invocation for time */
  handoffs?: number
  /** consecutive times a heavy phase waited for a fresh worker */
  defers?: number
  /** the prompt has been shrunk after a timeout */
  lean?: boolean
  /** a half that came back with stages missing: only those are re-asked */
  fill?: { of: GenPhase; missing: StageKey[]; partial: CasePart1 | CasePart2 }
  /** first half of the case, written by the 'generate' phase */
  half?: CasePart1
  /** stages of the current half already written by lean (chunked) calls */
  partial?: { of: GenPhase; head?: Pick<CasePart1, 'title' | 'patient'>; stages: CaseStage[] }
  /** ISO time the row is waiting for (a spent daily quota); the resume cron's cap counts from it */
  quotaResetAt?: string
  /** quota waits taken (one per case: a second one counts as an ordinary attempt) */
  quotaWaits?: number
  draft?: CaseJson
  model?: string
  check?: SelfCheck & { repaired?: boolean; skipped?: string }
  /** unknown [S#] ids removed from the model's output, for the log */
  citationRepairs?: string[]
  lastError?: string
}

export interface RowState {
  status: string
  phase: Phase | null
  work: Work | null
  nextAttemptAt: string | null
}

export interface SetPhaseOpts {
  /** epoch ms: do not run before this (the resume cron waits for it) */
  nextAttemptAt?: number | null
  /** shown on the row while it is still generating (last provider error) */
  note?: string | null
}

export interface CaseStore {
  load(caseId: string, owner: string): Promise<RowState | null>
  setPhase(caseId: string, phase: Phase, work: Work, opts?: SetPhaseOpts): Promise<void>
  finalize(owner: string, caseId: string, w: Work, c: CaseJson, sources: Record<string, unknown>): Promise<void>
}

/** Builds the request for one engine; null = this engine cannot take it (not sent). */
export type Planner<M> = (t: EngineInfo) => JsonPlan<M> | null

export type CallJson = <T, M>(plan: Planner<M>, opts: { maxTokens: number; deadline: number }) => Promise<{ value: T; model: string; meta: M }>

export interface PipelineDeps {
  store: CaseStore
  callJson: CallJson
  /** starts the row's next phase in a fresh invocation */
  chain: (caseId: string, owner: string) => Promise<void>
  now: () => number
  sleep: (ms: number) => Promise<void>
  /** ms this worker can still spend before it is reaped */
  remainingWallMs: () => number
  phaseBudgetMs: number
  /** token budget of the lean engines (Groq); default GROQ_LIMITS */
  leanLimits?: LeanLimits
  log?: (...args: unknown[]) => void
}

// ------------------------------------------------------------------ tunables
export const MAX_ATTEMPTS = 4
/** wait before attempt 2, 3, 4 after a provider error */
export const BACKOFF_MS = [60_000, 5 * 60_000, 15 * 60_000]
export const MIN_PHASE_MS = 30_000 // below this a model call cannot finish — hand off
// The watchdog fires at remainingWallMs(), so a phase must give up strictly
// earlier than that. This is that head start.
export const GUARD_MARGIN_MS = 10_000
// A chained request can be routed back to this same dying worker, so a handoff
// may need repeating until it is reaped.
export const HANDOFF_WAIT_MS = 4_000
export const MAX_HANDOFFS = 12
// generate / generate2 / repair write up to 13–20 k tokens and need most of a
// fresh worker. The phase chained from a finished phase often lands back on that
// worker with only ~40–60 s left, which used to burn one of MAX_ATTEMPTS on a
// certain timeout. Such a phase is instead deferred to the resume cron, which
// starts it in a fresh worker.
export const HEAVY_PHASES: ReadonlySet<string> = new Set(['generate', 'generate2', 'repair'])
export const MIN_HEAVY_PHASE_MS = 95_000
export const DEFER_MS = 20_000
export const MAX_DEFERS = 6
export const LEAN_SOURCES = 12
export const LEAN_CHARS = 1100
export const LEAN_FIGURES = 20
/** after a quota reset, start a little later than the reset itself */
export const QUOTA_SLACK_MS = 2 * 60_000
/** a 429 wait this long is a daily-quota wait */
export const QUOTA_WAIT_MIN_MS = 30 * 60_000

// ------------------------------------------------------------------ prompts
const DIFFICULTY_TEXT: Record<string, string> = {
  moderate: 'MODERATE: a classic presentation with one or two subtle features; a well-prepared fellow should get it.',
  hard: 'HARD: an atypical presentation or an important mimic in the differential; requires integrating labs, imaging and pathology.',
  'board-killer':
    'BOARD-KILLER: a rare variant, a superimposed second problem, or a misleading early finding; the key clue is easy to overlook. Still 100% supported by the sources.',
}

export const GEN_SYSTEM = `You write board-exam (pediatric nephrology subspecialty board) clinical cases for a pediatric nephrology fellow in Iran.

GROUNDING — the most important rule
- Every medical fact, criterion, threshold, interpretation and drug dose in model answers, pearls, learning points and summary must come from the numbered SOURCES given to you, and must carry their ids in square brackets, e.g. [S3] or [S2, S7]. A citation may only follow a statement that the cited passage itself supports.
- If something a fellow should know is not in the SOURCES, write «${NOT_FOUND_FA}» for that point instead of filling it in from memory, and list it in not_found.
- DOSES: only from the Harriet Lane sources (or a textbook/guideline source that states the dose). Compute the dose for THIS patient's weight (and BSA if dosed per m²: Mosteller √(height×weight/3600)) and eGFR (bedside Schwartz 0.413 × height(cm) / SCr(mg/dL)), show the arithmetic, respect the max dose and the Chapter 31 renal adjustment when it applies. Put each dose also in doses[]. A drug listed under MISSING DRUGS has no monograph: say «دوز ${NOT_FOUND_FA}» for it unless a textbook source states it.
- IMAGES: never describe an image as if it were shown. Imaging is written as a radiology report in text. For pathology you may attach figures ONLY by their F# ids from FIGURES (figure_ids), and only when the figure shows THIS disease or the exact finding described (a figure of a different disease is worse than none; leave figure_ids empty if nothing matches).

CASE DESIGN
- A realistic, internally consistent child (or neonate/adolescent) case. Labs must fit the final diagnosis and each other (anion gap, osmolality, FENa/TTKG etc. must compute correctly from the given numbers). Use SI or conventional units as Iranian hospitals do (Cr mg/dL, BUN mg/dL, Na/K mEq/L).
- Exactly 7 stages in this order: presentation, exam, labs, imaging, workup, diagnosis, management.
  presentation: age, sex, chief complaint, HPI, past/family/drug history.
  exam: vital signs with the BP and its percentile for age/sex/height, growth (weight/height with percentile), full focused exam.
  labs: content = 1–2 sentences; labs[] = the full initial table: U/A with microscopy, CBC, BUN/Cr, electrolytes, VBG/ABG, and urine indices (FENa, TTKG, UACR/UPCR, urine Ca/Cr, urine anion gap …) when relevant. ref_range must be age-appropriate; flag H/L/N, C = critical.
  imaging: text reports (US / VCUG / DMSA / MAG3 / CT / MRI as relevant), with measurements.
  workup: serology, complement, genetics, and kidney biopsy with LM / IF / EM findings when relevant (attach matching F# figures).
  diagnosis: content = a short synthesis of the decisive data WITHOUT naming the diagnosis; the question asks for the diagnosis (and its subtype/mechanism).
  management: content = the current weight, height, SCr and eGFR the plan must be based on; the question asks for acute and long-term management with exact doses and follow-up.
- Each stage's question is answered BEFORE the next stage opens, so a stage's content must never give away the answer to its own question, and earlier stages must never reveal later findings or the diagnosis. Before the diagnosis stage, questions ask for a ranked differential, the next test or an interpretation — never "what is the diagnosis", and no mcq option before the diagnosis stage may name the final diagnosis or its specific subtype. Good questions: ranked differential diagnosis, the single most useful next test, interpretation of a finding (e.g. compute the anion gap and say what it means), mechanism.
- Use mcq (4–5 options, one best answer, plausible distractors) for 2–3 of the 7 stages; the rest free text. model_answer explains WHY (for mcq: why the right one is right and the main distractor is wrong), with citations. rubric = 2–6 short key points a full answer must contain (used for grading). hints = 1–2 graded hints that narrow the thinking without giving the answer.
- pearl = one high-yield board pearl tied to the stage, with citation.
- title: a short Persian title that does NOT reveal the diagnosis (e.g. «شیرخوار ۴ ماهه با polyuria و عدم وزن‌گیری»).
- summary: 4–6 sentences; learning_points: 4–7 bullets, each cited; mnemonic: a short memorable mnemonic only if it fits naturally (else empty strings).

LANGUAGE: Persian (Farsi) prose; keep medical terms, drug names, lab names, units and numbers in English/Latin script. Markdown allowed in content/model_answer (bold, bullet lists, short tables). No LaTeX.`

export function genPrompt(w: Pick<Work, 'topic' | 'difficulty' | 'seed' | 'avoid' | 'sources' | 'figures' | 'missingDrugs'>): string {
  const src = w.sources.map((s) => `[${s.id}] ${s.label}${s.heading ? ` — ${s.heading}` : ''}\n${s.text}`).join('\n\n-----\n\n')
  const figs = w.figures.length ? w.figures.map((f) => `[${f.id}] ${f.label}`).join('\n') : '(none)'
  return `TOPIC: ${w.topic.name} (category: ${w.topic.category})
DIFFICULTY: ${DIFFICULTY_TEXT[w.difficulty] ?? w.difficulty}
PATIENT SEED (vary age/sex/setting accordingly): ${w.seed}
${w.avoid.length ? `DO NOT REPEAT these earlier cases of this topic (choose a different presentation, age, variant or twist):\n- ${w.avoid.join('\n- ')}\n` : ''}
MISSING DRUGS (no Harriet Lane monograph in the user's library): ${w.missingDrugs.length ? w.missingDrugs.join(', ') : 'none'}

FIGURES (attach by id only when they match):
${figs}

SOURCES:
${src}`
}

/**
 * The output contract again, at the very end of the prompt: after 20 k tokens
 * of sources the model forgets the stage list and the id range, which is
 * where both of the common validation failures came from.
 */
export function contractReminder(keys: readonly StageKey[], w: Pick<Work, 'sources' | 'figures'>, extra = ''): string {
  const ids = w.sources.map((s) => s.id)
  const figs = w.figures.map((f) => f.id)
  return `

FINAL REMINDER — OUTPUT CONTRACT (check your JSON against it before answering)
- "stages" has exactly ${keys.length} item${keys.length > 1 ? 's' : ''}, in this order: ${keys.map((k, i) => `${i + 1}. "${k}"`).join(', ')}. No other stage keys, no duplicates.
- Every stage object has: key, title, content (non-empty), labs[], figure_ids[], question {type "free"|"mcq", prompt, options[], correct_option, model_answer, rubric[], hints[]}, pearl.${extra}
- The ONLY valid source ids are: ${ids.join(', ')}. There is no ${nextId(ids)} or any other id — never cite one. If no listed source supports a statement, write «${NOT_FOUND_FA}» instead of a citation.
- The ONLY valid figure ids are: ${figs.length ? figs.join(', ') : '(none — leave figure_ids empty)'}.`
}

function nextId(ids: string[]): string {
  const n = Math.max(0, ...ids.map((id) => Number(id.slice(1)) || 0))
  return `S${n + 1}`
}

export const CHECK_SYSTEM = `You are a meticulous pediatric nephrology board examiner reviewing a generated teaching case for internal consistency and source fidelity before it is published. Be strict but only flag real problems.`

export function checkPrompt(c: CaseJson, sources: SourceEntry[], figures: SourceEntry[]): string {
  const src = sources.map((s) => `[${s.id}] ${s.label}\n${s.text}`).join('\n\n-----\n\n')
  const attached = new Set(c.stages.flatMap((s) => s.figure_ids))
  const figs = figures.filter((f) => attached.has(f.id)).map((f) => `[${f.id}] ${f.label}`)
  return `Check this case. Report issues as major (would mislead a learner: wrong lab arithmetic, labs that contradict the diagnosis, a dose or calculation not matching the cited Harriet Lane passage or exceeding its max, eGFR computed wrong, a citation whose passage does not support the statement, a stage that gives away its own answer or a later stage, a question or mcq option before the diagnosis stage that names the final diagnosis, an mcq whose keyed answer is wrong, an attached figure (figure_ids) that does not show this patient's disease/finding — fix: remove it) or minor (wording, small omissions). For each: location (e.g. "stages[2].labs", "doses[1]"), the problem, and the exact fix. consistent = true only if there are no major issues.

CASE JSON:
${JSON.stringify(c)}

ATTACHED FIGURES (library figures, shown to the learner beside the stage):
${figs.length ? figs.join('\n') : '(none)'}

SOURCES:
${src}`
}

// ------------------------------------------------------------------ helpers
export function errorText(e: unknown): string {
  // "AI (429, quota)" marks a spent daily quota: the app then holds «ساخت دوباره» until the reset
  return e instanceof LlmError ? `AI (${e.status}${e.status === 429 && e.extra?.quota ? ', quota' : ''}): ${e.message}` : String((e as Error)?.message ?? e)
}

/** Provider trouble that waiting can fix: quota/rate limit, outage, timeout. */
export function isTransient(e: unknown): boolean {
  return e instanceof LlmError && (e.status === 429 || e.status === 503 || e.status === 504)
}

export function backoffMs(attempt: number): number {
  return BACKOFF_MS[Math.min(Math.max(attempt, 1), BACKOFF_MS.length) - 1]
}

/**
 * Shrinks the prompt after a timeout: fewer, shorter passages and fewer
 * figures. Never drops a source the written first half already cites, nor a
 * drug monograph (they sit at the end of the list and carry every dose) —
 * dropping those is what produced "unknown source ids cited: S13".
 */
export function leanify(w: Work): void {
  if (w.lean) return
  const keep = new Set(w.half ? citedIds(JSON.stringify(w.half)) : [])
  const keepFig = new Set((w.half?.stages ?? []).flatMap((s) => s.figure_ids ?? []))
  let libs = 0
  w.sources = w.sources
    .filter((s) => {
      if (s.kind === 'drug' || keep.has(s.id)) return true
      if (libs >= LEAN_SOURCES) return false
      libs++
      return true
    })
    .map((s) => (s.kind === 'drug' || keep.has(s.id) ? s : { ...s, text: s.text.slice(0, LEAN_CHARS) }))
  let figs = 0
  w.figures = w.figures.filter((f) => keepFig.has(f.id) || figs++ < LEAN_FIGURES)
  w.lean = true
}

/** The sources a finished case actually cites (+ attached figures), as stored on the row. */
export function usedSourceMap(w: Work, c: CaseJson): Record<string, Omit<SourceEntry, 'text'> & { excerpt: string }> {
  const used = new Set(citedIds(JSON.stringify(c)))
  for (const d of c.doses) for (const id of d.source_ids ?? []) used.add(id)
  for (const s of c.stages) for (const f of s.figure_ids) used.add(f)
  const out: Record<string, Omit<SourceEntry, 'text'> & { excerpt: string }> = {}
  for (const s of [...w.sources, ...w.figures]) {
    if (!used.has(s.id)) continue
    const { text, ...rest } = s
    out[s.id] = { ...rest, excerpt: text.slice(0, 600) }
  }
  return out
}

// ------------------------------------------------------------------ the step
/**
 * Runs the row's current phase (at most one model call) and chains the next
 * one. Throws when the case must be failed; the caller records the error.
 */
export async function runPhase(deps: PipelineDeps, owner: string, caseId: string): Promise<void> {
  const log = deps.log ?? (() => {})
  const started = deps.now()
  const row = await deps.store.load(caseId, owner)
  if (!row || row.status !== 'generating' || !row.work || !row.phase) return
  // still inside a backoff window: a stray duplicate step must not jump the queue
  if (row.nextAttemptAt && Date.parse(row.nextAttemptAt) > started) return
  const w = row.work
  const phase = row.phase

  // Only promise the model what this worker can actually sit through.
  const budget = Math.min(deps.phaseBudgetMs, deps.remainingWallMs() - GUARD_MARGIN_MS)
  if (budget < MIN_PHASE_MS) {
    // This worker is nearly out of time. Re-chain so a fresh one picks the
    // phase up; the row keeps its phase and work, so nothing is recomputed.
    const handoffs = (w.handoffs ?? 0) + 1
    if (handoffs > MAX_HANDOFFS) throw new Error(`phase "${phase}" could not get a worker with enough time left`)
    log('handoff', caseId, phase, `#${handoffs}`)
    await deps.store.setPhase(caseId, phase, { ...w, handoffs })
    // an immediate re-chain is likely routed straight back to this same worker
    await deps.sleep(HANDOFF_WAIT_MS)
    return deps.chain(caseId, owner)
  }
  if (w.handoffs) w.handoffs = 0
  if (HEAVY_PHASES.has(phase) && budget < MIN_HEAVY_PHASE_MS && (w.defers ?? 0) < MAX_DEFERS) {
    // Not a failed attempt: just wait for a worker with the whole wall clock.
    const defers = (w.defers ?? 0) + 1
    log('defer', caseId, phase, `budget ${Math.round(budget / 1000)} s`, `#${defers}`)
    await deps.store.setPhase(caseId, phase, { ...w, defers }, { nextAttemptAt: started + DEFER_MS })
    return
  }
  if (w.defers) w.defers = 0
  const ctx: Ctx = { deps, owner, caseId, w, started, deadline: started + budget, log }

  if (phase === 'generate' || phase === 'generate2' || phase === 'fill') return generationPhase(ctx, phase)
  if (phase === 'check') return checkPhase(ctx)
  if (phase === 'repair') return repairPhase(ctx)
}

interface Ctx {
  deps: PipelineDeps
  owner: string
  caseId: string
  w: Work
  started: number
  deadline: number
  log: (...args: unknown[]) => void
}

async function advance(ctx: Ctx, phase: Phase, opts?: SetPhaseOpts) {
  await ctx.deps.store.setPhase(ctx.caseId, phase, ctx.w, opts)
  if (opts?.nextAttemptAt) return // the resume cron starts it when the wait is over
  return ctx.deps.chain(ctx.caseId, ctx.owner)
}

/** Full-size plan for the engines with a large budget (Gemini, OpenRouter, OpenAI). */
function fullPlan<M>(system: string, prompt: string, schema: Record<string, unknown>, maxTokens: number, meta: M): JsonPlan<M> {
  return { system, prompt, schema, maxTokens, meta }
}

type GenMeta = { lean: false } | LeanMeta

async function generationPhase(ctx: Ctx, phase: GenPhase | 'fill') {
  const { w, deps, deadline } = ctx
  const limits = deps.leanLimits ?? GROQ_LIMITS
  const retry = w.errs.length ? `\n\nYOUR PREVIOUS OUTPUT WAS REJECTED. Fix ALL of these problems and return this part again:\n- ${w.errs.join('\n- ')}` : ''
  const origin: GenPhase = phase === 'fill' ? (w.fill?.of ?? 'generate') : phase
  if (phase === 'fill' && !w.fill) {
    // nothing to fill (should not happen) — redo the parent phase
    return advance(ctx, origin)
  }
  w.attempt = (w.attempt ?? 0) + 1

  // stages of this half already written by earlier lean calls
  const part = phase !== 'fill' && w.partial?.of === origin ? w.partial : undefined
  if (phase !== 'fill' && w.partial && w.partial.of !== origin) w.partial = undefined
  const allKeys = origin === 'generate' ? PART1_KEYS : PART2_KEYS
  const remaining = allKeys.filter((k) => !part?.stages.some((s) => s.key === k))
  const needHead = origin === 'generate' && !part?.head

  let base: string | null = null
  const fullBase = () => (base ??= genPrompt(w))
  let plan: Planner<GenMeta>
  let maxTokens: number

  if (phase === 'fill') {
    const f = w.fill!
    const sofar = origin === 'generate2' ? { ...(w.half ?? {}), ...f.partial, stages: [...(w.half?.stages ?? []), ...(f.partial.stages ?? [])] } : f.partial
    maxTokens = 5000
    plan = (t) => {
      if (isLeanEngine(t)) {
        const head = (sofar as CasePart1).patient ? (sofar as CasePart1) : w.half
        return leanPlan(t, { w, keys: [...f.missing], head: false, tail: false, soFar: compactSoFar(head, sofar.stages ?? []), cited: citedSoFar(sofar), errs: [], wantOutput: maxTokens, schema: fillSchema(f.missing) }, limits)
      }
      const task = `\n\nTHE CASE SO FAR (already written — keep every detail consistent, do not rewrite it):\n${JSON.stringify(sofar)}\n\nWRITE ONLY THE MISSING STAGE${f.missing.length > 1 ? 'S' : ''}: ${f.missing.join(', ')}. Return {"stages": [...]} with exactly ${f.missing.length} item${f.missing.length > 1 ? 's' : ''}, nothing else.`
      return fullPlan(GEN_SYSTEM, `${fullBase()}${task}${contractReminder(f.missing, w)}`, fillSchema(f.missing), maxTokens, { lean: false })
    }
  } else {
    maxTokens = 13000
    const tailNote = ' Also return final_diagnosis, summary, learning_points (each cited), mnemonic {text, explanation}, doses[] and not_found[].'
    plan = (t) => {
      if (isLeanEngine(t)) {
        const keys = nextChunk(origin, remaining)
        const tail = origin === 'generate2' && keys.includes('management')
        const head = needHead && keys[0] === remaining[0]
        const soFarHead = part?.head ?? w.half
        const soFarStages = [...(origin === 'generate2' ? (w.half?.stages ?? []) : []), ...(part?.stages ?? [])]
        return leanPlan(
          t,
          { w, keys, head, tail, soFar: compactSoFar(soFarHead, soFarStages), cited: citedSoFar(w.half, part?.stages), errs: w.errs, wantOutput: maxTokens, schema: partSchema(keys, head, tail) },
          limits,
        )
      }
      if (part) {
        // a lean engine wrote the first stages of this half; finish it in one call
        const sofar = origin === 'generate2' ? { ...(w.half ?? {}), stages: [...(w.half?.stages ?? []), ...part.stages] } : { ...(part.head ?? {}), stages: part.stages }
        const task = `\n\nTHE CASE SO FAR (already written — keep every detail consistent, do not rewrite it):\n${JSON.stringify(sofar)}\n\nWRITE ONLY THESE STAGES: ${remaining.join(', ')} (in that order)${needHead ? ', plus the title and the patient' : ''}${origin === 'generate2' ? ', plus final_diagnosis, summary, learning_points, mnemonic, doses and not_found' : ''}.`
        return fullPlan(GEN_SYSTEM, `${fullBase()}${task}${retry}${contractReminder(remaining, w, origin === 'generate2' ? tailNote : '')}`, partSchema(remaining, needHead, origin === 'generate2'), maxTokens, { lean: false })
      }
      if (origin === 'generate') {
        const task = `\n\nWRITE PART 1 OF 2. Return ONLY the title, the patient, and the stages for ${PART1_KEYS.join(', ')} (in that order) — nothing else. The remaining stages, the diagnosis and the management plan are written in a second pass, so do not reveal or decide them here beyond what these four stages legitimately contain.`
        return fullPlan(GEN_SYSTEM, `${fullBase()}${task}${retry}${contractReminder(PART1_KEYS, w)}`, CASE_PART1_SCHEMA, maxTokens, { lean: false })
      }
      const task = `\n\nWRITE PART 2 OF 2. The first half of this case is already written and is given below; keep every detail of it consistent (same patient, same numbers) and do NOT repeat it. Return ONLY: stages for ${PART2_KEYS.join(', ')} (in that order), plus final_diagnosis, summary, learning_points, mnemonic, doses and not_found.\n\nPART 1 ALREADY WRITTEN:\n${JSON.stringify(w.half)}`
      return fullPlan(GEN_SYSTEM, `${fullBase()}${task}${retry}${contractReminder(PART2_KEYS, w, tailNote)}`, CASE_PART2_SCHEMA, maxTokens, { lean: false })
    }
  }

  let r: { value: unknown; model: string; meta: GenMeta }
  try {
    r = await deps.callJson<unknown, GenMeta>(plan, { maxTokens, deadline })
  } catch (e) {
    if (isTransient(e)) return deferAfterProviderError(ctx, phase, e)
    if (!(e instanceof SyntaxError)) throw e
    return retryOrFail(ctx, origin, ['output was not valid JSON (it was probably cut off — be more concise)'])
  }
  if (phase !== 'fill') w.model = r.model

  if (phase === 'fill') {
    const f = w.fill!
    const v = r.value as { stages?: CaseStage[] } | null
    const filled = normalizeStages(v?.stages, f.missing).stages
    const raw = { ...f.partial, stages: [...(f.partial.stages ?? []), ...filled] }
    return origin === 'generate' ? acceptPart1(ctx, phase, raw as CasePart1) : acceptPart2(ctx, phase, raw as CasePart2)
  }

  const v = (r.value ?? {}) as Partial<CasePart1> & Partial<CasePart2>
  if (!r.meta.lean && !part) {
    // the usual path: a whole half in one call
    return origin === 'generate' ? acceptPart1(ctx, phase, v as CasePart1) : acceptPart2(ctx, phase, v as CasePart2)
  }

  // A chunk (lean engine), or the rest of a half begun by one: add what came back.
  const asked = r.meta.lean ? r.meta.keys : remaining
  const got = normalizeStages(v.stages, asked).stages
  const head = part?.head ?? (v.title && v.patient ? { title: v.title, patient: v.patient } : undefined)
  const stages = [...(part?.stages ?? []), ...got]
  const left = allKeys.filter((k) => !stages.some((s) => s.key === k))
  ctx.log(r.meta.lean ? 'lean chunk' : 'rest of half', origin, `asked ${asked.join(',')}`, `got ${got.map((s) => s.key).join(',') || 'none'}`, left.length ? `left ${left.join(',')}` : 'half complete')

  if (!left.length || !r.meta.lean) {
    // complete (or a full-size engine answered the rest): validate as usual
    w.partial = undefined
    return origin === 'generate' ? acceptPart1(ctx, phase, { ...(head ?? {}), stages } as CasePart1) : acceptPart2(ctx, phase, { ...v, stages } as CasePart2)
  }
  if (!got.length) return retryOrFail(ctx, origin, [`returned none of the requested stages (${asked.join(', ')})`])
  // progress: keep it, and give the engine's per-minute window time to empty
  w.partial = { of: origin, head, stages }
  w.attempt = 0
  w.errs = []
  // note: null — this wait is pacing, not a provider error (the app keeps showing «در حال ساخت»)
  return advance(ctx, origin, { nextAttemptAt: deps.now() + LEAN_SPACING_MS, note: null })
}

/** Structural repair, then validation, of a first half. */
async function acceptPart1(ctx: Ctx, phase: GenPhase | 'fill', p: CasePart1) {
  const { w } = ctx
  if (!p || typeof p !== 'object') return retryOrFail(ctx, 'generate', ['output is not an object'])
  const ns = normalizeStages(p.stages, PART1_KEYS)
  p.stages = ns.stages
  if (ns.dropped || ns.reordered) ctx.log('repaired part 1 stages', { dropped: ns.dropped, reordered: ns.reordered })
  if (ns.missing.length) return fillOrRetry(ctx, phase, 'generate', ns.missing, p)
  const cites = repairCitations(p, new Set(w.sources.map((s) => s.id)))
  noteCitationRepair(ctx, cites.removed)
  const errs = validatePart1(p, new Set(w.figures.map((f) => f.id)))
  ctx.log('generate', 'attempt', w.attempt, errs.length ? JSON.stringify(errs.slice(0, 10)) : 'valid')
  if (errs.length) return retryOrFail(ctx, 'generate', errs)
  w.half = p
  w.attempt = 0
  w.errs = []
  w.fill = undefined
  return advance(ctx, 'generate2')
}

/** Structural repair, citation repair, then validation, of the merged case. */
async function acceptPart2(ctx: Ctx, phase: GenPhase | 'fill', p: CasePart2) {
  const { w } = ctx
  if (!p || typeof p !== 'object') return retryOrFail(ctx, 'generate2', ['output is not an object'])
  const ns = normalizeStages(p.stages, PART2_KEYS)
  p.stages = ns.stages
  if (ns.dropped || ns.reordered) ctx.log('repaired part 2 stages', { dropped: ns.dropped, reordered: ns.reordered })
  if (ns.missing.length) return fillOrRetry(ctx, phase, 'generate2', ns.missing, p)
  const value = mergeParts(w.half!, p)
  const srcIds = new Set(w.sources.map((s) => s.id))
  noteCitationRepair(ctx, repairCitations(value, srcIds).removed)
  const errs = validateCase(value, srcIds, new Set(w.figures.map((f) => f.id)))
  ctx.log('generate2', 'attempt', w.attempt, errs.length ? JSON.stringify(errs.slice(0, 10)) : 'valid')
  if (errs.length) return retryOrFail(ctx, 'generate2', errs)
  w.draft = value
  w.attempt = 0
  w.errs = []
  w.fill = undefined
  return advance(ctx, 'check')
}

/** Missing stages: re-ask just those (once per attempt), else retry the whole half. */
async function fillOrRetry(ctx: Ctx, phase: GenPhase | 'fill', origin: GenPhase, missing: StageKey[], partial: CasePart1 | CasePart2) {
  const { w } = ctx
  if (phase === 'fill') return retryOrFail(ctx, origin, [`stages still missing after a targeted re-ask: ${missing.join(', ')}`])
  if (w.attempt >= MAX_ATTEMPTS) throw new Error(`${origin} failed after ${w.attempt} attempts: missing stages ${missing.join(', ')}`)
  ctx.log('missing stages', missing.join(', '), '— asking for only those')
  w.fill = { of: origin, missing, partial }
  return advance(ctx, 'fill')
}

async function retryOrFail(ctx: Ctx, origin: GenPhase, errs: string[]) {
  const { w } = ctx
  if (w.attempt >= MAX_ATTEMPTS) throw new Error(`${origin} failed validation ${w.attempt} times: ${errs.slice(0, 6).join(' | ')}`)
  w.errs = errs
  w.fill = undefined
  // a rejected merged half is rewritten from scratch, chunks included
  if (w.partial?.of === origin && errs.some((e) => !e.startsWith('returned none'))) w.partial = undefined
  // A merged-case fault that lives in the first half (its title or its four
  // stages) cannot be fixed by rewriting the second half, so go back a pass.
  if (origin === 'generate2' && errs.some((e) => e.startsWith('title') || /^stages\[[0-3]\]/.test(e))) {
    w.half = undefined
    return advance(ctx, 'generate')
  }
  return advance(ctx, origin)
}

/** Quota / outage / timeout: keep the row generating and come back later. */
async function deferAfterProviderError(ctx: Ctx, phase: Phase, e: unknown) {
  const { w, deps } = ctx
  const msg = errorText(e)
  if (w.attempt >= MAX_ATTEMPTS) throw new Error(`${msg} (پس از ${MAX_ATTEMPTS} تلاش)`)
  // a timeout means the prompt was too big for the time a worker has
  if (e instanceof LlmError && e.status === 504) leanify(w)
  let wait = backoffMs(w.attempt)
  const now = deps.now()
  if (e instanceof LlmError && e.status === 429) {
    // Every engine is limited. Retrying 1/5/15 minutes later only burns
    // requests against a spent quota: wait until the first engine is back
    // (Gemini's daily quota: midnight Pacific).
    const backAt = e.extra?.retryAt ?? (e.extra?.quota ? nextPacificMidnight(now) : null)
    if (backAt && backAt - now > wait) {
      wait = backAt - now + QUOTA_SLACK_MS
      if (wait >= QUOTA_WAIT_MIN_MS && (w.quotaWaits ?? 0) < 1) {
        // waiting for the reset is not a failed try: the attempt is given back once
        w.quotaWaits = (w.quotaWaits ?? 0) + 1
        w.attempt = Math.max(0, w.attempt - 1)
        w.quotaResetAt = new Date(now + wait).toISOString()
      }
    }
  }
  w.lastError = msg
  ctx.log('provider error on', phase, `attempt ${w.attempt}/${MAX_ATTEMPTS}`, msg, `— retrying in ${Math.round(wait / 60_000)} min`)
  return advance(ctx, phase, { nextAttemptAt: now + wait, note: msg })
}

function noteCitationRepair(ctx: Ctx, removed: string[]) {
  if (!removed.length) return
  const all = new Set([...(ctx.w.citationRepairs ?? []), ...removed])
  ctx.w.citationRepairs = [...all]
  ctx.log('removed unknown source ids', [...new Set(removed)].join(', '))
}

async function checkPhase(ctx: Ctx) {
  const { w, deps, deadline } = ctx
  const c = w.draft!
  try {
    const cited = new Set(citedIds(JSON.stringify(c)))
    for (const d of c.doses) for (const id of d.source_ids ?? []) cited.add(id)
    const prompt = checkPrompt(c, w.sources.filter((s) => cited.has(s.id)), w.figures)
    // the whole case + its sources is far over a lean engine's per-minute budget: not sent there
    const r = await deps.callJson<SelfCheck, null>((t) => (isLeanEngine(t) ? null : fullPlan(CHECK_SYSTEM, prompt, SELF_CHECK_SCHEMA, 6000, null)), { maxTokens: 6000, deadline })
    w.check = r.value
  } catch (e) {
    // the self-check is a quality pass, not a gate: publish unchecked rather than lose the case
    ctx.log('self-check failed', errorText(e))
    w.check = { consistent: false, issues: [], skipped: `self-check failed: ${errorText(e)}` }
  }
  const major = (w.check.issues ?? []).filter((i) => i.severity === 'major')
  if (major.length) return advance(ctx, 'repair')
  return finish(ctx, c)
}

async function repairPhase(ctx: Ctx) {
  const { w, deps, deadline } = ctx
  const c = w.draft!
  const major = (w.check?.issues ?? []).filter((i) => i.severity === 'major')
  const fixPrompt = `${genPrompt(w)}\n\nHere is a draft case and the examiner's major issues. Return the complete corrected case (same schema), fixing every issue and changing nothing else unnecessarily.\n\nDRAFT:\n${JSON.stringify(c)}\n\nISSUES:\n${major.map((i) => `- ${i.location}: ${i.problem} → ${i.fix}`).join('\n')}${contractReminder(STAGE_KEYS, w)}`
  let final = c
  try {
    const fixed = await deps.callJson<CaseJson, null>((t) => (isLeanEngine(t) ? null : fullPlan(GEN_SYSTEM, fixPrompt, CASE_SCHEMA, 20000, null)), { maxTokens: 20000, deadline })
    const v = fixed.value
    const ns = normalizeStages(v?.stages, STAGE_KEYS)
    if (ns.missing.length) {
      w.check!.skipped = `repair output rejected: missing stages ${ns.missing.join(', ')}`
    } else {
      v.stages = ns.stages
      const srcIds = new Set(w.sources.map((s) => s.id))
      noteCitationRepair(ctx, repairCitations(v, srcIds).removed)
      const errs = validateCase(v, srcIds, new Set(w.figures.map((f) => f.id)))
      if (!errs.length) {
        final = v
        w.check!.repaired = true
      } else w.check!.skipped = `repair output rejected: ${errs.slice(0, 3).join(' | ')}`
    }
  } catch (e) {
    w.check!.skipped = `repair failed: ${errorText(e)}`
  }
  return finish(ctx, final)
}

async function finish(ctx: Ctx, c: CaseJson) {
  await ctx.deps.store.finalize(ctx.owner, ctx.caseId, ctx.w, c, usedSourceMap(ctx.w, c))
  ctx.log('ready', ctx.caseId, ctx.w.topic.slug, ctx.w.difficulty)
}
