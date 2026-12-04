// Lean prompts for engines with a small tokens-per-minute budget (Groq's
// on_demand tier: 8 000 TPM, and Groq counts the request's max_tokens against
// it as well). The full prompt (18 passages × 1 800 chars + the JSON schema)
// is 8–14 k tokens, so on Groq it always failed with 413 "Request too large".
//
// A lean request
// - writes only one or two stages per call (GROQ_CHUNKS), so the answer fits
//   in what is left of the budget;
// - sends fewer, shorter passages (cited ones first, drug monographs only for
//   the management stage) and a compact instruction block;
// - describes the JSON in one short line instead of repeating the schema;
// - is shrunk until its estimated input is under the cap — or not sent at all.

import { estimateJsonInput, type JsonPlan } from '../_shared/ai/simpleCalls.ts'
import { citedIds, NOT_FOUND_FA, type CasePart1, type CaseStage, type StageKey } from './caseSchema.ts'
import type { SourceEntry, Work } from './pipeline.ts'

export interface EngineInfo {
  provider: string
  model: string
  jsonMode: 'schema' | 'object' | 'prompt'
}

export interface LeanLimits {
  /** the engine's tokens-per-minute cap (input + max_tokens must stay under it) */
  tpm: number
  /** hard cap on the estimated input tokens */
  inputCap: number
  /** below this many output tokens a chunk cannot be written: do not send */
  minOutput: number
}

/** Groq on_demand: 8 000 TPM. Override with GROQ_TPM_LIMIT for a paid tier. */
export const GROQ_LIMITS: LeanLimits = { tpm: 8000, inputCap: 6000, minOutput: 1600 }
/** Engines that get the lean, chunked prompt. */
export const LEAN_PROVIDERS = new Set(['groq'])
export const isLeanEngine = (t: Pick<EngineInfo, 'provider'>) => LEAN_PROVIDERS.has(t.provider)
/** Wait between two lean calls of one case, so the per-minute window has emptied. */
export const LEAN_SPACING_MS = 60_000
/** Room left under the TPM cap for estimation error. */
const SAFETY_TOKENS = 150

/** What a lean generation call writes, in order. */
export const GROQ_CHUNKS: Record<'generate' | 'generate2', StageKey[][]> = {
  generate: [
    ['presentation', 'exam'],
    ['labs', 'imaging'],
  ],
  generate2: [['workup', 'diagnosis'], ['management']],
}

/** The next chunk to write: the first group with a stage still missing (only its missing stages). */
export function nextChunk(of: 'generate' | 'generate2', remaining: readonly StageKey[]): StageKey[] {
  for (const group of GROQ_CHUNKS[of]) {
    const left = group.filter((k) => remaining.includes(k))
    if (left.length) return left
  }
  return [...remaining]
}

export const LEAN_SYSTEM = `You write one part of a pediatric nephrology board-exam teaching case for a fellow in Iran. Persian prose; medical terms, drug names, lab names, units and numbers in English. Markdown allowed, no LaTeX.
RULES
- Every fact, threshold, interpretation and dose must come from SOURCES and carry its id, e.g. [S3]. If no source supports a point write «${NOT_FOUND_FA}».
- Doses only from a source that states them (Harriet Lane): compute for THIS patient's weight (eGFR = 0.413 × height cm / SCr), show the arithmetic, respect the max dose and the renal adjustment.
- Before the diagnosis stage never name or hint at the diagnosis; no question or mcq option there may name it. A stage never gives away its own question's answer.
- Labs consistent with each other and the diagnosis; age-appropriate ref_range; flag H/L/N/C.
- Each stage: content; question (type "free", or "mcq" with 4–5 options and one best answer); model_answer explaining why, with citations; rubric 2–6 short points; 1–2 hints; one cited pearl.
- figure_ids only from FIGURES and only when the figure shows this disease/finding, else [].
- Be concise: the whole JSON answer must stay short.`

const STAGE_GUIDE: Record<StageKey, string> = {
  presentation: 'presentation: age, sex, chief complaint, HPI, past/family/drug history.',
  exam: 'exam: vitals with BP percentile for age/sex/height, growth percentiles, focused exam.',
  labs: 'labs: 1–2 sentences + labs[] (U/A with microscopy, CBC, BUN/Cr, electrolytes, gas, urine indices when relevant).',
  imaging: 'imaging: radiology reports in text (US/VCUG/DMSA/CT/MRI as relevant), with measurements.',
  workup: 'workup: serology, complement, genetics, biopsy LM/IF/EM as relevant (attach matching F# figures).',
  diagnosis: 'diagnosis: a synthesis of the decisive data WITHOUT naming the diagnosis; the question asks for the diagnosis.',
  management: "management: current weight, height, SCr, eGFR; the question asks for acute and long-term management with exact doses.",
}

const STAGE_SHAPE = `{"key","title","content","labs":[{"panel","test","value","unit","ref_range","flag":"H|L|N|C"}],"figure_ids":[],"question":{"type":"free|mcq","prompt","options":[],"correct_option":-1,"model_answer","rubric":[],"hints":[]},"pearl"}`
const HEAD_SHAPE = `"title","patient":{"age","sex":"male|female","weight_kg":0,"height_cm":0}`
const TAIL_SHAPE = `"final_diagnosis","summary","learning_points":[],"mnemonic":{"text","explanation"},"doses":[{"drug","indication","source_dose","calculation","max_dose","renal_adjustment","source_ids":[]}],"not_found":[]`

/** One-line description of the expected JSON (replaces the 2–3 k token schema). */
export function schemaHint(keys: readonly StageKey[], head: boolean, tail: boolean): string {
  return `{${head ? `${HEAD_SHAPE},` : ''}"stages":[${keys.length} × ${STAGE_SHAPE}] (keys in order: ${keys.join(', ')})${tail ? `,${TAIL_SHAPE}` : ''}}`
}

/** The case written so far, compactly: enough to stay consistent, far smaller than its JSON. */
export function compactSoFar(head: Pick<CasePart1, 'title' | 'patient'> | undefined, stages: CaseStage[], chars = 380): string {
  const lines: string[] = []
  if (head?.patient) lines.push(`title: ${head.title ?? ''} | patient: ${head.patient.age}, ${head.patient.sex}, ${head.patient.weight_kg} kg, ${head.patient.height_cm} cm`)
  for (const s of stages) {
    let l = `[${s.key}] ${String(s.content ?? '').replace(/\s+/g, ' ').slice(0, chars)}`
    if (s.labs?.length) l += `\n  labs: ${s.labs.slice(0, 30).map((x) => `${x.test} ${x.value}${x.unit ? ` ${x.unit}` : ''}${x.flag && x.flag !== 'N' ? ` (${x.flag})` : ''}`).join('; ')}`
    if (s.key === 'workup' || s.key === 'diagnosis') l += `\n  answer: ${String(s.question?.model_answer ?? '').replace(/\s+/g, ' ').slice(0, chars)}`
    lines.push(l)
  }
  return lines.join('\n')
}

export interface LeanRequest {
  w: Pick<Work, 'topic' | 'difficulty' | 'seed' | 'avoid' | 'sources' | 'figures' | 'missingDrugs'>
  keys: StageKey[]
  head: boolean
  tail: boolean
  /** compact text of the case so far ('' for the first chunk) */
  soFar: string
  /** source ids the case so far cites (kept first) */
  cited: string[]
  /** validator feedback from a rejected attempt */
  errs: string[]
  /** max_tokens the full-size call would have asked for */
  wantOutput: number
  /** sent only to an engine with native schema mode (others get the one-line hint) */
  schema: Record<string, unknown>
}

export interface LeanMeta {
  lean: true
  keys: StageKey[]
  head: boolean
  tail: boolean
  estInput: number
}

function sourceBlock(list: SourceEntry[], chars: number): string {
  return list.map((s) => `[${s.id}] ${s.label.slice(0, 140)}${s.heading ? ` — ${s.heading.slice(0, 80)}` : ''}\n${s.text.replace(/\s+/g, ' ').slice(0, s.kind === 'drug' ? Math.round(chars * 1.4) : chars)}`).join('\n---\n')
}

/**
 * A lean plan for one chunk, or null when nothing that small still makes
 * sense (the router then skips this engine without sending anything).
 */
export function leanPlan(engine: EngineInfo, req: LeanRequest, limits: LeanLimits): JsonPlan<LeanMeta> | null {
  const { w, keys, head, tail } = req
  const needDrugs = keys.includes('management')
  const needFigs = keys.includes('workup')
  const cited = new Set(req.cited)
  // cited passages first, then drug monographs (management only), then the rest in retrieval order
  const pool = [
    ...w.sources.filter((s) => cited.has(s.id) && (s.kind !== 'drug' || needDrugs)),
    ...(needDrugs ? w.sources.filter((s) => s.kind === 'drug' && !cited.has(s.id)) : []),
    ...w.sources.filter((s) => s.kind !== 'drug' && !cited.has(s.id)),
  ]
  const required = new Set(pool.filter((s) => s.kind === 'drug').map((s) => s.id))
  let count = Math.min(pool.length, 6 + required.size)
  let chars = 900
  const target = Math.min(limits.inputCap, limits.tpm - Math.min(req.wantOutput, 2600) - SAFETY_TOKENS)
  const figs = needFigs ? w.figures.slice(0, 8).map((f) => `[${f.id}] ${f.label.slice(0, 120)}`) : []
  const avoid = w.avoid.slice(0, 3).map((a) => a.slice(0, 90))
  const errs = req.errs.slice(0, 5).map((e) => e.slice(0, 160))

  const build = () => {
    const chosen = pool.slice(0, count)
    const prompt = `TOPIC: ${w.topic.name} (${w.topic.category}) | DIFFICULTY: ${w.difficulty} | PATIENT SEED: ${w.seed}
${avoid.length ? `AVOID repeating: ${avoid.join(' / ')}\n` : ''}${needDrugs ? `MISSING DRUGS (no monograph): ${w.missingDrugs.join(', ') || 'none'}\n` : ''}${req.soFar ? `\nCASE SO FAR (already written — keep every detail consistent, do not rewrite it):\n${req.soFar}\n` : ''}${figs.length ? `\nFIGURES:\n${figs.join('\n')}\n` : ''}
SOURCES:
${sourceBlock(chosen, chars)}

TASK: write ONLY these stage${keys.length > 1 ? 's' : ''}, in order: ${keys.join(', ')}.${head ? ' Also the title (Persian, must not reveal the diagnosis) and the patient.' : ''}${tail ? ' Also final_diagnosis, summary (3–4 sentences), learning_points (3–5, each cited), mnemonic (empty strings if none fits), doses[] and not_found[].' : ''}
${keys.map((k) => STAGE_GUIDE[k]).join('\n')}${errs.length ? `\nYOUR PREVIOUS OUTPUT WAS REJECTED — fix: ${errs.join(' | ')}` : ''}
Valid source ids: ${chosen.map((s) => s.id).join(', ')} (no others). Valid figure ids: ${figs.length ? w.figures.slice(0, 8).map((f) => f.id).join(', ') : 'none — leave figure_ids empty'}.`
    return { prompt, chosen }
  }

  const hint = schemaHint(keys, head, tail)
  for (let guard = 0; guard < 40; guard++) {
    const { prompt } = build()
    const est = estimateJsonInput(engine, { system: LEAN_SYSTEM, prompt, schema: req.schema, schemaHint: hint })
    if (est <= target || (est <= limits.inputCap && count <= 3 && chars <= 350)) {
      const maxTokens = Math.min(req.wantOutput, limits.tpm - est - SAFETY_TOKENS)
      if (maxTokens < limits.minOutput) return null
      return { system: LEAN_SYSTEM, prompt, schema: req.schema, schemaHint: hint, maxTokens, meta: { lean: true, keys, head, tail, estInput: est } }
    }
    // shrink: shorter passages first, then fewer (never below 3, never a needed monograph)
    if (chars > 500) chars -= 150
    else if (count > Math.max(3, required.size + 1)) count--
    else if (chars > 350) chars -= 50
    else return null
  }
  return null
}

/** Source ids cited anywhere in what has been written so far. */
export function citedSoFar(...parts: unknown[]): string[] {
  return [...new Set(parts.flatMap((p) => (p ? citedIds(JSON.stringify(p)) : [])))]
}
