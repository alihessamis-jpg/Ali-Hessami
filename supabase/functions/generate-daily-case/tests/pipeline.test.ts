// Daily Case pipeline — the three production failure patterns, replayed with a
// mocked model, an in-memory row and a fake resume cron:
//   1. "generate failed validation twice: stages must have exactly 4 items in this order: …"
//   2. "generate2 failed validation twice: unknown source ids cited: S13"
//   3. "AI (504): همهٔ موتورهای هوش مصنوعی مجاز موقتاً در دسترس نیستند"
// Each must now end with status 'ready'. No network, no API keys.
import { describe, expect, it } from 'vitest'
import { LlmError } from '../../_shared/ai/simpleCalls.ts'
import { strictSchema } from '../../_shared/ai/providers/openaiCompat.ts'
import {
  CASE_PART1_SCHEMA,
  CASE_PART2_SCHEMA,
  PART1_KEYS,
  PART2_KEYS,
  SELF_CHECK_SCHEMA,
  STAGE_KEYS,
  UNSOURCED_FA,
  normalizeStages,
  repairCitations,
  type CaseJson,
  type CasePart1,
  type CasePart2,
  type CaseStage,
  type StageKey,
} from '../caseSchema.ts'
import {
  BACKOFF_MS,
  DEFER_MS,
  MAX_ATTEMPTS,
  leanify,
  runPhase,
  type CaseStore,
  type Phase,
  type PipelineDeps,
  type SourceEntry,
  type Work,
} from '../pipeline.ts'

// ------------------------------------------------------------------ fixtures
const src = (n: number, kind: SourceEntry['kind'] = 'lib'): SourceEntry => ({
  id: `S${n}`,
  kind,
  label: `Book · p. ${n}`,
  book: 'Book',
  heading: `h${n}`,
  chapterId: null,
  anchor: null,
  pages: `p. ${n}`,
  text: `passage ${n} `.repeat(200),
})
// 14 library passages + a Harriet Lane monograph at the end, as retrieve() orders them
const SOURCES = [...Array.from({ length: 14 }, (_, i) => src(i + 1)), src(15, 'drug')]

function stage(key: StageKey, cite = 'S1'): CaseStage {
  return {
    key,
    title: key,
    content: `محتوای ${key}`,
    labs: key === 'labs' ? Array.from({ length: 6 }, (_, i) => ({ panel: 'BMP', test: `t${i}`, value: '1', unit: 'mg/dL', ref_range: '0-2', flag: 'N' as const })) : [],
    figure_ids: [],
    question: {
      type: 'free',
      prompt: `سؤال ${key}`,
      options: [],
      correct_option: -1,
      model_answer: key === 'management' ? `prednisolone 2 mg/kg = 32 mg [S15]` : `پاسخ [${cite}]`,
      rubric: ['نکته'],
      hints: ['راهنما'],
    },
    pearl: `pearl [${cite}]`,
  }
}

const part1 = (stages: CaseStage[] = PART1_KEYS.map((k) => stage(k))): CasePart1 => ({
  title: 'کودک ۴ ساله با ادم',
  patient: { age: '4 y', sex: 'male', weight_kg: 16, height_cm: 100 },
  stages,
})

const part2 = (over: Partial<CasePart2> = {}): CasePart2 => ({
  stages: PART2_KEYS.map((k) => stage(k, 'S2')),
  final_diagnosis: 'Minimal change disease',
  summary: 'خلاصه [S1]',
  learning_points: ['اول [S1]', 'دوم [S2]', 'سوم [S3]'],
  mnemonic: { text: '', explanation: '' },
  doses: [{ drug: 'prednisolone', indication: 'NS', source_dose: '2 mg/kg/day', calculation: '2 × 16', max_dose: '60 mg', renal_adjustment: '-', source_ids: ['S15'] }],
  not_found: [],
  ...over,
})

const CONSISTENT = { consistent: true, issues: [] }

// ------------------------------------------------------------------ harness
type Reply = { value: unknown } | { error: unknown }
type Kind = 'part1' | 'part2' | 'fill' | 'check' | 'case'

interface Call {
  kind: Kind
  prompt: string
  schema: Record<string, unknown>
}

function kindOf(schema: Record<string, unknown>): Kind {
  if (schema === CASE_PART1_SCHEMA) return 'part1'
  if (schema === CASE_PART2_SCHEMA) return 'part2'
  if (schema === SELF_CHECK_SCHEMA) return 'check'
  const req = (schema as { required?: string[] }).required ?? []
  return req.length === 1 && req[0] === 'stages' ? 'fill' : 'case'
}

interface Row {
  status: 'generating' | 'ready' | 'failed'
  phase: Phase | null
  work: Work | null
  nextAttemptAt: string | null
  error: string | null
  caseJson: CaseJson | null
  selfCheck: unknown
}

/**
 * Runs a case from the 'generate' phase to the end. `replies` answers the
 * model calls in order. Chained phases run at once; a row waiting on
 * next_attempt_at is picked up the way daily_case_resume_stalled() does it:
 * the clock jumps to that time and the column is cleared.
 */
async function simulate(replies: Reply[], opts: { stopOnWait?: boolean; chainedWallMs?: number } = {}) {
  // a chained step can land on the worker that just finished the previous
  // phase (little wall clock left); a cron step always gets a fresh one
  let wallMs = 140_000
  let clock = Date.parse('2026-12-02T23:30:00Z')
  const start = clock
  const calls: Call[] = []
  const waits: number[] = []
  const queue: string[] = []
  const row: Row = {
    status: 'generating',
    phase: 'generate',
    work: { topic: { id: 't', slug: 'mcd', name: 'Nephrotic syndrome', category: 'glomerular', search_terms: [], drugs: [], last_used_at: null }, difficulty: 'hard', seed: 'toddler', avoid: [], sources: structuredClone(SOURCES), figures: [], missingDrugs: [], attempt: 0, errs: [] },
    nextAttemptAt: null,
    error: null,
    caseJson: null,
    selfCheck: null,
  }
  const store: CaseStore = {
    async load() {
      return { status: row.status, phase: row.phase, work: structuredClone(row.work), nextAttemptAt: row.nextAttemptAt }
    },
    async setPhase(_id, phase, work, opts) {
      if (row.status !== 'generating') return
      row.phase = phase
      row.work = structuredClone(work)
      row.nextAttemptAt = opts?.nextAttemptAt ? new Date(opts.nextAttemptAt).toISOString() : null
      if (opts?.note !== undefined) row.error = opts.note
      if (opts?.nextAttemptAt) waits.push(opts.nextAttemptAt - clock)
    },
    async finalize(_o, _id, w, c) {
      Object.assign(row, { status: 'ready', error: null, phase: null, work: null, nextAttemptAt: null, caseJson: c, selfCheck: { ...(w.check ?? {}), citationRepairs: w.citationRepairs ?? [] } })
    },
  }
  const deps: PipelineDeps = {
    store,
    callJson: async <T,>(_s: string, prompt: string, schema: Record<string, unknown>) => {
      calls.push({ kind: kindOf(schema), prompt, schema })
      const r = replies.shift()
      if (!r) throw new Error(`unexpected model call #${calls.length} (${kindOf(schema)})`)
      if ('error' in r) throw r.error
      return { value: structuredClone(r.value) as T, model: 'mock' }
    },
    chain: async (id) => {
      queue.push(id)
    },
    now: () => clock,
    sleep: async () => {},
    remainingWallMs: () => wallMs,
    phaseBudgetMs: 120_000,
  }
  const step = () =>
    runPhase(deps, 'owner', 'case').catch((e) => {
      Object.assign(row, { status: 'failed', error: String((e as Error).message), phase: null, work: null, nextAttemptAt: null })
    })
  queue.push('case')
  for (let guard = 0; guard < 60; guard++) {
    if (queue.length) {
      queue.shift()
      if (guard > 0 && opts.chainedWallMs) wallMs = opts.chainedWallMs
      await step()
    } else if (row.status === 'generating' && row.nextAttemptAt && !opts.stopOnWait) {
      // the resume cron: due row → clear next_attempt_at, POST {action:'step'}
      clock = Date.parse(row.nextAttemptAt)
      row.nextAttemptAt = null
      wallMs = 140_000
      await step()
    } else break
  }
  return { row, calls, waits, elapsedMs: clock - start, leftover: replies.length }
}

// ------------------------------------------------------------------ 1. stages
describe('failure 1 — stages wrong / missing / extra are repaired, not rejected', () => {
  it('re-orders, drops the extra stage, and re-asks only the missing one', async () => {
    // imaging missing, workup does not belong to part 1, and the order is wrong
    const bad = part1([stage('labs'), stage('presentation'), stage('workup'), stage('exam')])
    const { row, calls, leftover } = await simulate([
      { value: bad },
      { value: { stages: [stage('imaging')] } },
      // part 2 comes back reversed
      { value: part2({ stages: [...PART2_KEYS].reverse().map((k) => stage(k, 'S2')) }) },
      { value: CONSISTENT },
    ])
    expect(row.status).toBe('ready')
    expect(leftover).toBe(0)
    expect(calls.map((c) => c.kind)).toEqual(['part1', 'fill', 'part2', 'check'])
    // the fill call asked for imaging only, with a one-item schema
    expect(calls[1].prompt).toContain('WRITE ONLY THE MISSING STAGE: imaging')
    const fillStages = (calls[1].schema as { properties: { stages: { minItems: number; items: { properties: { key: { enum: string[] } } } } } }).properties.stages
    expect(fillStages.minItems).toBe(1)
    expect(fillStages.items.properties.key.enum).toEqual(['imaging'])
    expect(row.caseJson!.stages.map((s) => s.key)).toEqual([...STAGE_KEYS])
  })

  it('a part 1 that wrote all seven stages keeps the first four, with no extra call', async () => {
    const { row, calls } = await simulate([{ value: part1(STAGE_KEYS.map((k) => stage(k))) }, { value: part2() }, { value: CONSISTENT }])
    expect(row.status).toBe('ready')
    expect(calls.map((c) => c.kind)).toEqual(['part1', 'part2', 'check'])
  })

  it('the prompt ends with the output contract: stage order and the exact id list', async () => {
    const { calls } = await simulate([{ value: part1() }, { value: part2() }, { value: CONSISTENT }])
    const tail = calls[0].prompt.slice(-900)
    expect(tail).toContain('1. "presentation", 2. "exam", 3. "labs", 4. "imaging"')
    expect(tail).toContain('S1, S2, S3, S4, S5, S6, S7, S8, S9, S10, S11, S12, S13, S14, S15')
    expect(tail).toContain('There is no S16')
  })

  it('stage key enum + item count go to Gemini, item counts are stripped for strict OpenAI-style engines', () => {
    const st = (CASE_PART1_SCHEMA.properties.stages as unknown as { minItems: number; maxItems: number; items: { properties: { key: { enum: string[] } } } })
    expect([st.minItems, st.maxItems]).toEqual([4, 4])
    expect(st.items.properties.key.enum).toEqual([...PART1_KEYS])
    expect(JSON.stringify(strictSchema(CASE_PART1_SCHEMA))).not.toMatch(/minItems|maxItems/)
  })

  it('normalizeStages keeps the non-empty copy of a duplicated key', () => {
    const empty = { ...stage('exam'), content: ' ' }
    const r = normalizeStages([stage('presentation'), empty, stage('exam'), stage('labs'), stage('imaging')], PART1_KEYS)
    expect(r.missing).toEqual([])
    expect(r.dropped).toBe(1)
    expect(r.stages[1].content).toBe('محتوای exam')
  })
})

// ------------------------------------------------------------------ 2. citations
describe('failure 2 — unknown source ids are removed and marked, not rejected', () => {
  it('a case citing S13 when only S1–S12 were given ends ready, with the claim marked unsourced', async () => {
    const sources = SOURCES.filter((s) => !['S13', 'S14'].includes(s.id))
    const p1 = part1()
    p1.stages[0].pearl = 'pearl [S13]' // part 1 is never id-checked by itself before this change
    const p2 = part2({ learning_points: ['اول [S2, S13]', 'دوم [S1]', 'سوم [S3]'] })
    p2.doses[0].source_ids = ['S13']
    const sim = simulateWithSources(sources, [{ value: p1 }, { value: p2 }, { value: CONSISTENT }])
    const { row, calls } = await sim
    expect(row.status).toBe('ready')
    expect(calls.map((c) => c.kind)).toEqual(['part1', 'part2', 'check'])
    const json = JSON.stringify(row.caseJson)
    expect(json).not.toContain('S13')
    expect(row.caseJson!.stages[0].pearl).toBe(`pearl (${UNSOURCED_FA})`)
    expect(row.caseJson!.learning_points[0]).toBe('اول [S2]')
    expect(row.caseJson!.doses[0].source_ids).toEqual([])
    expect(row.caseJson!.doses[0].source_dose).toContain(UNSOURCED_FA)
    expect((row.selfCheck as { citationRepairs: string[] }).citationRepairs).toEqual(['S13'])
  })

  it('only a case with no valid citation at all is failed (after the attempt cap)', async () => {
    const ungrounded = () => {
      const p = part2({ summary: 'x', learning_points: ['a [S99]', 'b [S99]', 'c [S99]'] })
      p.stages.forEach((s) => {
        s.pearl = 'p [S99]'
        s.question.model_answer = s.key === 'management' ? 'dose 10 mg [S99]' : 'a [S99]'
      })
      p.doses = []
      return p
    }
    const p1 = part1(PART1_KEYS.map((k) => stage(k, 'S99')))
    const { row, calls } = await simulate([{ value: p1 }, ...Array.from({ length: MAX_ATTEMPTS }, () => ({ value: ungrounded() }))])
    expect(row.status).toBe('failed')
    expect(row.error).toContain('no statement cites a valid source')
    expect(calls.filter((c) => c.kind === 'part2')).toHaveLength(MAX_ATTEMPTS)
  })

  it('repairCitations keeps valid ids in a mixed bracket', () => {
    const o = { a: 'x [S1, S40]', b: ['y [S40]'], doses: [] }
    const r = repairCitations(o, new Set(['S1']))
    expect(o).toEqual({ a: 'x [S1]', b: [`y (${UNSOURCED_FA})`], doses: [] })
    expect(r.removed).toEqual(['S40', 'S40'])
  })
})

async function simulateWithSources(sources: SourceEntry[], replies: Reply[]) {
  const original = SOURCES.splice(0, SOURCES.length, ...sources)
  try {
    return await simulate(replies)
  } finally {
    SOURCES.splice(0, SOURCES.length, ...original)
  }
}

// ------------------------------------------------------------------ 3. provider errors
const unavailable = (status: number) => ({ error: new LlmError(status, 'همهٔ موتورهای هوش مصنوعی مجاز موقتاً در دسترس نیستند (محدودیت یا اختلال).') })

describe('failure 3 — 504 / quota keep the row generating and retry with backoff', () => {
  it('two 504s and a 429 later, the case is ready; waits are 1, 5 then 1 minutes', async () => {
    const { row, calls, waits, elapsedMs } = await simulate([
      unavailable(504),
      unavailable(504),
      { value: part1() },
      unavailable(429),
      { value: part2() },
      { value: CONSISTENT },
    ])
    expect(row.status).toBe('ready')
    expect(row.error).toBeNull()
    expect(calls.map((c) => c.kind)).toEqual(['part1', 'part1', 'part1', 'part2', 'part2', 'check'])
    // part 1: attempt 1 → +1 min, attempt 2 → +5 min; part 2 starts its own count
    expect(waits).toEqual([BACKOFF_MS[0], BACKOFF_MS[1], BACKOFF_MS[0]])
    expect(elapsedMs).toBe(BACKOFF_MS[0] + BACKOFF_MS[1] + BACKOFF_MS[0])
    // the timeout shrank the prompt, without dropping the drug monograph at the end
    expect(calls[1].prompt.length).toBeLessThan(calls[0].prompt.length)
    expect(calls[1].prompt).toContain('[S15]')
  })

  it('between attempts the row stays generating with next_attempt_at and a readable note', async () => {
    const { row } = await simulate([unavailable(429)], { stopOnWait: true })
    expect(row.status).toBe('generating')
    expect(row.phase).toBe('generate')
    expect(Date.parse(row.nextAttemptAt!) - Date.parse('2026-12-02T23:30:00Z')).toBe(BACKOFF_MS[0])
    expect(row.error).toContain('AI (429)')
    expect(row.work!.attempt).toBe(1)
  })

  it('gives up after 4 attempts with 1, 5, 15 minute waits', async () => {
    const { row, calls, waits } = await simulate(Array.from({ length: MAX_ATTEMPTS }, () => unavailable(504)))
    expect(row.status).toBe('failed')
    expect(calls).toHaveLength(4)
    expect(waits).toEqual(BACKOFF_MS)
    expect(row.error).toContain('AI (504)')
    expect(row.error).toContain(`پس از ${MAX_ATTEMPTS} تلاش`)
  })

  it('a 401 (bad key) still fails at once — waiting cannot fix it', async () => {
    const { row, calls } = await simulate([unavailable(401)])
    expect(row.status).toBe('failed')
    expect(calls).toHaveLength(1)
  })
})

describe('heavy phase chained onto a half-spent worker', () => {
  it('waits for a fresh worker instead of burning an attempt on a sure timeout', async () => {
    // production 2026-12-04: generate2 chained back onto the worker that ran
    // generate, ~55 s left, timed out, then succeeded a minute later
    const { row, calls, waits } = await simulate([{ value: part1() }, { value: part2() }, { value: CONSISTENT }], { chainedWallMs: 60_000 })
    expect(row.status).toBe('ready')
    expect(calls.map((c) => c.kind)).toEqual(['part1', 'part2', 'check'])
    expect(waits).toEqual([DEFER_MS])
  })

  it('the light check phase still runs on a half-spent worker', async () => {
    const { row, waits } = await simulate([{ value: part1() }, { value: part2() }, { value: CONSISTENT }], { chainedWallMs: 80_000 })
    expect(row.status).toBe('ready')
    // only generate2 (heavy) waited; check ran at once
    expect(waits).toEqual([DEFER_MS])
  })
})

describe('leanify', () => {
  it('keeps drug monographs and every source the first half cites', () => {
    const w = { sources: structuredClone(SOURCES), figures: [], half: part1(PART1_KEYS.map((k) => stage(k, 'S14'))) } as unknown as Work
    leanify(w)
    const ids = w.sources.map((s) => s.id)
    expect(ids).toContain('S14')
    expect(ids).toContain('S15')
    expect(ids.filter((id) => !['S14', 'S15'].includes(id))).toHaveLength(12)
    expect(w.lean).toBe(true)
  })
})
