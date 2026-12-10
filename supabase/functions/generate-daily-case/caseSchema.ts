// JSON schema + validator for one Daily Case. Mirrors src/types/dailyCase.ts
// (keep the two in sync).

export const STAGE_KEYS = ['presentation', 'exam', 'labs', 'imaging', 'workup', 'diagnosis', 'management'] as const
export type StageKey = (typeof STAGE_KEYS)[number]

export interface CaseLab {
  panel: string
  test: string
  value: string
  unit: string
  ref_range: string
  flag: 'H' | 'L' | 'N' | 'C'
}

export interface CaseQuestion {
  type: 'free' | 'mcq'
  prompt: string
  options: string[]
  correct_option: number
  model_answer: string
  rubric: string[]
  hints: string[]
}

export interface CaseStage {
  key: StageKey
  title: string
  content: string
  labs: CaseLab[]
  figure_ids: string[]
  question: CaseQuestion
  pearl: string
}

export interface CaseDose {
  drug: string
  indication: string
  source_dose: string
  calculation: string
  max_dose: string
  renal_adjustment: string
  source_ids: string[]
}

export interface CaseJson {
  title: string
  patient: { age: string; sex: 'male' | 'female'; weight_kg: number; height_cm: number }
  stages: CaseStage[]
  final_diagnosis: string
  summary: string
  learning_points: string[]
  mnemonic: { text: string; explanation: string }
  doses: CaseDose[]
  not_found: string[]
}

const str = { type: 'string' }
const strArr = { type: 'array', items: str }

const PATIENT_SCHEMA = {
  type: 'object',
  required: ['age', 'sex', 'weight_kg', 'height_cm'],
  properties: { age: str, sex: { type: 'string', enum: ['male', 'female'] }, weight_kg: { type: 'number' }, height_cm: { type: 'number' } },
}

const STAGE_SCHEMA = {
  type: 'object',
  required: ['key', 'title', 'content', 'labs', 'figure_ids', 'question', 'pearl'],
  properties: {
    key: { type: 'string', enum: [...STAGE_KEYS] },
    title: str,
    content: str,
    labs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['panel', 'test', 'value', 'unit', 'ref_range', 'flag'],
        properties: { panel: str, test: str, value: str, unit: str, ref_range: str, flag: { type: 'string', enum: ['H', 'L', 'N', 'C'] } },
      },
    },
    figure_ids: strArr,
    question: {
      type: 'object',
      required: ['type', 'prompt', 'options', 'correct_option', 'model_answer', 'rubric', 'hints'],
      properties: {
        type: { type: 'string', enum: ['free', 'mcq'] },
        prompt: str,
        options: strArr,
        correct_option: { type: 'integer' },
        model_answer: str,
        rubric: strArr,
        hints: strArr,
      },
    },
    pearl: str,
  },
}

const CLOSING_PROPS = {
  final_diagnosis: str,
  summary: str,
  learning_points: strArr,
  mnemonic: { type: 'object', required: ['text', 'explanation'], properties: { text: str, explanation: str } },
  doses: {
    type: 'array',
    items: {
      type: 'object',
      required: ['drug', 'indication', 'source_dose', 'calculation', 'max_dose', 'renal_adjustment', 'source_ids'],
      properties: { drug: str, indication: str, source_dose: str, calculation: str, max_dose: str, renal_adjustment: str, source_ids: strArr },
    },
  },
  not_found: strArr,
}

export const CASE_SCHEMA = {
  type: 'object',
  required: ['title', 'patient', 'stages', 'final_diagnosis', 'summary', 'learning_points', 'mnemonic', 'doses', 'not_found'],
  properties: {
    title: str,
    patient: PATIENT_SCHEMA,
    stages: { type: 'array', items: STAGE_SCHEMA },
    ...CLOSING_PROPS,
  },
} as const

// A whole case is 10–15 k output tokens, which at flash speeds takes longer
// than an edge worker's whole life. It is therefore written in two halves,
// one model call each: the first four stages, then the last three plus the
// closing fields. See PART1_KEYS / PART2_KEYS.
export const PART1_KEYS = STAGE_KEYS.slice(0, 4)
export const PART2_KEYS = STAGE_KEYS.slice(4)

/**
 * A stages[] schema that only admits the given keys, with the exact item
 * count. Gemini enforces enum / minItems / maxItems in responseSchema; the
 * OpenAI-compatible engines get the same schema minus the item counts (see
 * strictSchema). normalizeStages() repairs whatever still comes back wrong.
 */
export function stagesSchema(keys: readonly StageKey[]) {
  return {
    type: 'array',
    minItems: keys.length,
    maxItems: keys.length,
    items: { ...STAGE_SCHEMA, properties: { ...STAGE_SCHEMA.properties, key: { type: 'string', enum: [...keys] } } },
  }
}

export const CASE_PART1_SCHEMA = {
  type: 'object',
  required: ['title', 'patient', 'stages'],
  properties: { title: str, patient: PATIENT_SCHEMA, stages: stagesSchema(PART1_KEYS) },
} as const

export const CASE_PART2_SCHEMA = {
  type: 'object',
  required: ['stages', 'final_diagnosis', 'summary', 'learning_points', 'mnemonic', 'doses', 'not_found'],
  properties: { stages: stagesSchema(PART2_KEYS), ...CLOSING_PROPS },
} as const

/** Some stages of a half, optionally with the head (title, patient) and/or the closing fields. */
export function partSchema(keys: readonly StageKey[], head: boolean, tail: boolean) {
  return {
    type: 'object',
    required: [...(head ? ['title', 'patient'] : []), 'stages', ...(tail ? Object.keys(CLOSING_PROPS) : [])],
    properties: { ...(head ? { title: str, patient: PATIENT_SCHEMA } : {}), stages: stagesSchema(keys), ...(tail ? CLOSING_PROPS : {}) },
  }
}

/** Schema for re-asking only the stages that came back missing. */
export function fillSchema(keys: readonly StageKey[]) {
  return { type: 'object', required: ['stages'], properties: { stages: stagesSchema(keys) } }
}

export type CasePart1 = Pick<CaseJson, 'title' | 'patient' | 'stages'>
export type CasePart2 = Omit<CaseJson, 'title' | 'patient'>

/**
 * Checks the first half on its own, with the same per-stage rules the merged
 * case gets, so a fault in these four stages is caught while they are still
 * the thing being written — the second pass cannot fix them.
 */
export function validatePart1(p: CasePart1, figureIds: Set<string>): string[] {
  const errs: string[] = []
  if (!p || typeof p !== 'object') return ['output is not an object']
  if (!p.title?.trim()) errs.push('title is empty')
  if (!p.patient || !(p.patient.weight_kg > 0) || !(p.patient.height_cm > 0)) errs.push('patient.weight_kg and patient.height_cm must be positive numbers')
  if (!Array.isArray(p.stages) || p.stages.length !== PART1_KEYS.length) {
    errs.push(`stages must have exactly ${PART1_KEYS.length} items in this order: ${PART1_KEYS.join(', ')}`)
  } else {
    p.stages.forEach((s, i) => validateStage(s, i, PART1_KEYS[i], figureIds, errs))
  }
  return errs
}

export function mergeParts(a: CasePart1, b: CasePart2): CaseJson {
  return { ...b, title: a.title, patient: a.patient, stages: [...(a.stages ?? []), ...(b.stages ?? [])] }
}

export const SELF_CHECK_SCHEMA = {
  type: 'object',
  required: ['consistent', 'issues'],
  properties: {
    consistent: { type: 'boolean' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        required: ['severity', 'location', 'problem', 'fix'],
        properties: { severity: { type: 'string', enum: ['major', 'minor'] }, location: str, problem: str, fix: str },
      },
    },
  },
} as const

export interface SelfCheck {
  consistent: boolean
  issues: { severity: 'major' | 'minor'; location: string; problem: string; fix: string }[]
}

export const FEEDBACK_SCHEMA = {
  type: 'object',
  required: ['score', 'correct', 'missed', 'comment'],
  properties: { score: { type: 'integer' }, correct: strArr, missed: strArr, comment: str },
} as const

export const NOT_FOUND_FA = 'در منابع Nephron یافت نشد'
/** Put where a citation pointed at a source that was never given to the model. */
export const UNSOURCED_FA = 'منبع در Nephron یافت نشد'
const CITE_RE = /\[(S\d+(?:\s*[,،]\s*S\d+)*)\]/g

/**
 * Engines in plain-JSON mode (Groq's json_object) don't follow the schema
 * strictly and sometimes return an object or array where a string belongs
 * (e.g. learning_points: [{"point": "… [S2]"}]). Reduce such a value to its
 * text instead of crashing on it.
 */
export function asText(v: unknown): string {
  if (typeof v === 'string') return v
  if (v == null) return ''
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join(' ')
  if (typeof v === 'object') return Object.values(v as Record<string, unknown>).map(asText).filter(Boolean).join(' — ')
  return ''
}

const textList = (v: unknown): string[] => (Array.isArray(v) ? v.map(asText).filter((x) => x.trim()) : [])

export function citedIds(text: string): string[] {
  const out: string[] = []
  for (const m of asText(text).matchAll(CITE_RE)) out.push(...m[1].split(/[,،]/).map((x) => x.trim()))
  return out
}

const hasCiteOrNotFound = (s: unknown) => citedIds(asText(s)).length > 0 || asText(s).includes('یافت نشد')

/** Per-stage rules, shared by the half-case and whole-case checks. Normalises in place. */
function validateStage(s: CaseStage, i: number, expectedKey: string, figureIds: Set<string>, errs: string[]): void {
  const where = `stages[${i}] (${s?.key})`
  if (!s || typeof s !== 'object') {
    errs.push(`${where}: missing`)
    return
  }
  if (s.key !== expectedKey) errs.push(`${where}: key must be "${expectedKey}"`)
  // coerce text fields an engine returned as objects/arrays
  if (s.content != null && typeof s.content !== 'string') s.content = asText(s.content)
  if (s.pearl != null && typeof s.pearl !== 'string') s.pearl = asText(s.pearl)
  if (s.question && typeof s.question === 'object') {
    const qq = s.question
    if (qq.prompt != null && typeof qq.prompt !== 'string') qq.prompt = asText(qq.prompt)
    if (qq.model_answer != null && typeof qq.model_answer !== 'string') qq.model_answer = asText(qq.model_answer)
    if (Array.isArray(qq.rubric)) qq.rubric = textList(qq.rubric)
    if (Array.isArray(qq.hints)) qq.hints = textList(qq.hints)
    if (Array.isArray(qq.options)) qq.options = qq.options.map(asText)
  }
  if (!s.content?.trim()) errs.push(`${where}: content is empty`)
  if (!Array.isArray(s.labs)) s.labs = []
  if (!Array.isArray(s.figure_ids)) s.figure_ids = []
  s.figure_ids = s.figure_ids.filter((f) => {
    if (figureIds.has(f)) return true
    errs.push(`${where}: unknown figure id ${f} (use only ids from FIGURES)`)
    return false
  })
  if (s.key === 'labs' && s.labs.length < 6) errs.push(`${where}: give the initial labs as a labs[] table (at least 6 rows)`)
  const q = s.question
  if (!q?.prompt?.trim()) {
    errs.push(`${where}: question.prompt is empty`)
  } else {
    if (!q.model_answer?.trim()) errs.push(`${where}: question.model_answer is empty`)
    else if (!hasCiteOrNotFound(q.model_answer)) errs.push(`${where}: question.model_answer has no [S#] citation`)
    // One key point is thin but gradable. The prompt asks for 2–6; failing
    // the whole case over a short rubric costs another ~90 s model call,
    // which on a slow day is the difference between a case and no case.
    if (!Array.isArray(q.rubric) || q.rubric.length < 1) errs.push(`${where}: question.rubric needs at least 1 key point`)
    if (!Array.isArray(q.hints) || q.hints.length < 1) errs.push(`${where}: question.hints needs at least 1 hint`)
    if (q.type === 'mcq') {
      if (!Array.isArray(q.options) || q.options.length < 4) errs.push(`${where}: mcq needs at least 4 options`)
      else if (!(q.correct_option >= 0 && q.correct_option < q.options.length)) errs.push(`${where}: correct_option out of range`)
    } else {
      q.options = []
      q.correct_option = -1
    }
  }
  if (!s.pearl?.trim() || !hasCiteOrNotFound(s.pearl)) errs.push(`${where}: pearl must exist and carry an [S#] citation`)
}

/** Returns a list of problems (empty = valid). Also normalises small things in place. */
export function validateCase(c: CaseJson, sourceIds: Set<string>, figureIds: Set<string>): string[] {
  const errs: string[] = []
  if (!c || typeof c !== 'object') return ['output is not an object']
  for (const k of ['title', 'final_diagnosis', 'summary'] as const) {
    if (c[k] != null && typeof c[k] !== 'string') c[k] = asText(c[k])
  }
  if (Array.isArray(c.learning_points)) c.learning_points = textList(c.learning_points)
  if (Array.isArray(c.not_found)) c.not_found = textList(c.not_found)
  if (!c.title?.trim()) errs.push('title is empty')
  if (!c.final_diagnosis?.trim()) errs.push('final_diagnosis is empty')
  else if (c.title && c.title.toLowerCase().includes(c.final_diagnosis.toLowerCase().trim())) errs.push('title reveals the final diagnosis; rewrite the title')
  if (!c.patient || !(c.patient.weight_kg > 0) || !(c.patient.height_cm > 0)) errs.push('patient.weight_kg and patient.height_cm must be positive numbers')
  if (!Array.isArray(c.stages) || c.stages.length !== STAGE_KEYS.length) {
    errs.push(`stages must have exactly ${STAGE_KEYS.length} items in this order: ${STAGE_KEYS.join(', ')}`)
  } else {
    c.stages.forEach((s, i) => validateStage(s, i, STAGE_KEYS[i], figureIds, errs))
    const mgmt = c.stages[6]
    if (mgmt && !/\d/.test(mgmt.question?.model_answer ?? '')) errs.push('management model_answer must give concrete doses (numbers) or state that a dose was not found in the sources')
  }
  if (!Array.isArray(c.learning_points) || c.learning_points.length < 3) errs.push('learning_points needs at least 3 items')
  else c.learning_points.forEach((p, i) => !hasCiteOrNotFound(p) && errs.push(`learning_points[${i}] has no [S#] citation`))
  if (!c.mnemonic) c.mnemonic = { text: '', explanation: '' }
  if (!Array.isArray(c.doses)) c.doses = []
  if (!Array.isArray(c.not_found)) c.not_found = []

  // every citation must point at a real source (repairCitations() normally
  // removes the bad ones before this runs)
  const all = JSON.stringify(c)
  const cited = citedIds(all)
  const bad = [...new Set(cited.filter((id) => !sourceIds.has(id)))]
  if (bad.length) errs.push(`unknown source ids cited: ${bad.join(', ')} — cite only ids listed under SOURCES`)
  let grounded = cited.some((id) => sourceIds.has(id))
  for (const d of c.doses) {
    if (!d.source_ids?.length && !String(d.source_dose ?? '').includes('یافت نشد')) errs.push(`doses: ${d.drug} has no source_ids (or say «${NOT_FOUND_FA}»)`)
    for (const id of d.source_ids ?? []) {
      if (!sourceIds.has(id)) errs.push(`doses: ${d.drug} cites unknown ${id}`)
      else grounded = true
    }
  }
  if (!grounded) errs.push('no statement cites a valid source — the case must be grounded in the SOURCES ([S#] ids)')
  return errs
}

// ------------------------------------------------------------------ repairs
// The model's most common faults are structural (stages out of order, one
// missing, one extra) or a stray [S#] that was never in SOURCES. Rejecting
// the whole half for those costs a ~90 s call and, twice in a row, the day's
// case. These repair what can be repaired without the model.

export interface StageRepair {
  stages: CaseStage[]
  /** keys with no usable stage (absent or empty content) — re-ask only these */
  missing: StageKey[]
  /** stages thrown away: a key outside this part, or a duplicate */
  dropped: number
  reordered: boolean
}

/** Puts stages in `keys` order, drops extras and duplicates, reports what is missing. */
export function normalizeStages(stages: unknown, keys: readonly StageKey[]): StageRepair {
  const list = (Array.isArray(stages) ? stages : []).filter((s): s is CaseStage => !!s && typeof s === 'object')
  const hasContent = (s: CaseStage | undefined) => !!s && typeof s.content === 'string' && s.content.trim() !== ''
  const byKey = new Map<string, CaseStage>()
  let dropped = 0
  for (const s of list) {
    if (!(keys as readonly string[]).includes(s.key)) {
      dropped++
      continue
    }
    const prev = byKey.get(s.key)
    if (prev) dropped++
    // keep the first copy unless it is empty and this one is not
    if (!prev || (!hasContent(prev) && hasContent(s))) byKey.set(s.key, s)
  }
  const out: CaseStage[] = []
  const missing: StageKey[] = []
  for (const k of keys) {
    const s = byKey.get(k)
    if (hasContent(s)) out.push(s!)
    else missing.push(k)
  }
  const kept = list.filter((s) => out.includes(s))
  const reordered = kept.some((s, i) => s !== out[i])
  return { stages: out, missing, dropped, reordered }
}

export interface CitationRepair {
  /** unknown ids that were removed (with repeats) */
  removed: string[]
  /** statements whose only citations were unknown and now say UNSOURCED_FA */
  unsourced: number
}

/**
 * Removes [S#] ids that are not in `sourceIds`, in place, everywhere in the
 * object. A bracket left with no valid id becomes «(منبع در Nephron یافت نشد)»
 * so the claim is visibly unsourced instead of silently uncited. Dose rows get
 * the same treatment on source_ids.
 */
export function repairCitations(obj: unknown, sourceIds: Set<string>): CitationRepair {
  const removed: string[] = []
  let unsourced = 0
  const fix = (text: string) =>
    text.replace(CITE_RE, (_m, group: string) => {
      const ids = group.split(/[,،]/).map((x) => x.trim())
      const ok = ids.filter((id) => sourceIds.has(id))
      removed.push(...ids.filter((id) => !sourceIds.has(id)))
      if (ok.length) return `[${ok.join(', ')}]`
      unsourced++
      return `(${UNSOURCED_FA})`
    })
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return fix(v)
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) v[i] = walk(v[i])
      return v
    }
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      for (const k of Object.keys(o)) if (k !== 'source_ids') o[k] = walk(o[k])
    }
    return v
  }
  walk(obj)
  const doses = (obj as { doses?: CaseDose[] } | null)?.doses
  if (Array.isArray(doses)) {
    for (const d of doses) {
      if (!d || typeof d !== 'object') continue
      const ids = Array.isArray(d.source_ids) ? d.source_ids : []
      const ok = ids.filter((id) => sourceIds.has(id))
      removed.push(...ids.filter((id) => !sourceIds.has(id)))
      d.source_ids = ok
      if (!ok.length && ids.length && !String(d.source_dose ?? '').includes('یافت نشد')) {
        d.source_dose = `${d.source_dose ?? ''} (${UNSOURCED_FA})`.trim()
        unsourced++
      }
    }
  }
  return { removed, unsourced }
}
