// The assistant's bridge to the Pediatric Knowledge Base (پایگاه دانش اطفال).
//
// The 12 tools are the same code the peds-kb-mcp server runs
// (../_shared/peds-kb/), called in-process — never over HTTP. They run with
// the signed-in user's JWT client, so RLS keeps them inside the user's rows.
//
// What this file adds on top of the shared tools:
//  - provider-neutral ToolDefs (schemas cleaned of keys some engines reject);
//  - patient-mode auto-fill: age, sex, weight, height, latest creatinine,
//    eGFR and active medications from the chart fill any argument the model
//    left out (numbers only — never name, code, bed or date of birth);
//  - citation ids: every passage / drug monograph / calculation a tool returns
//    is registered so the model can cite it as [S#] like the library tools;
//  - privacy: tool output is scrubbed against the patient's identifiers
//    before it goes back to the model.
import type { ToolDef } from '../_shared/ai/providerTypes.ts'
import * as C from '../_shared/peds-kb/calc.ts'
import { KB_TOOLS, KB_TOOL_NAMES, runKbTool } from '../_shared/peds-kb/tools.ts'
import type { KbDb } from '../_shared/peds-kb/data.ts'
import type { Registry } from './tools.ts'

export { KB_TOOL_NAMES }

/** Drop JSON-schema keys that Gemini's function declarations reject. */
function cleanSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(cleanSchema)
  if (!s || typeof s !== 'object') return s
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === 'additionalProperties' || k === 'default') continue
    if (k === 'description' && v === '') continue
    out[k] = cleanSchema(v)
  }
  return out
}

export const KB_TOOL_DEFS: ToolDef[] = KB_TOOLS.map((t) => ({
  name: t.name,
  description: t.description,
  parameters: cleanSchema(t.inputSchema) as Record<string, unknown>,
}))

// ------------------------------------------------------------------ patient defaults
export interface PatientDefaults {
  age_years?: number
  sex?: 'M' | 'F'
  weight_kg?: number
  height_cm?: number
  scr_mg_dl?: number
  egfr?: number
  medications?: string[]
}

const num = (x: unknown): number | undefined => {
  const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN
  return Number.isFinite(n) ? n : undefined
}
export function normSex(s: unknown): 'M' | 'F' | undefined {
  const t = String(s ?? '').trim().toLowerCase()
  if (/^(m|male|boy|پسر|مذکر|آقا)/.test(t)) return 'M'
  if (/^(f|female|girl|دختر|مونث|مؤنث|خانم)/.test(t)) return 'F'
  return undefined
}
/** Creatinine row test names as entered on the chart (Cr, SCr, Creatinine, کراتینین). */
export const isCreatinineTest = (t: string) => /^(s?cr|creat(inine)?|serum creatinine|کراتینین)\b/i.test(t.trim()) && !/urine|u\s*cr|ucr|clearance|ratio/i.test(t)

/** Age in decimal years from DOB at `today`; DOB itself never leaves this function. */
export function ageFromDob(dob: string | null | undefined, today = new Date()): number | undefined {
  if (!dob) return undefined
  const d = new Date(dob)
  if (Number.isNaN(d.getTime())) return undefined
  return Math.round(((today.getTime() - d.getTime()) / (365.25 * 86400000)) * 100) / 100
}

export interface ChartRows {
  patient: { age?: unknown; sex?: unknown; dob?: string | null; weight?: unknown; height?: unknown } | null
  growth: { date: string; weight_kg?: unknown; height_cm?: unknown }[]
  labs: { date: string; test: string; value?: unknown }[]
  meds: { name: string; dose?: string | null; route?: string | null; freq?: string | null; active?: boolean | null }[]
}

/** Pure: chart rows → calculator inputs (latest weight/height/creatinine, eGFR from them). */
export function defaultsFromChart(c: ChartRows, today = new Date()): PatientDefaults {
  const d: PatientDefaults = {}
  const p = c.patient
  if (p) {
    d.age_years = ageFromDob(p.dob, today) ?? num(p.age)
    d.sex = normSex(p.sex)
  }
  const growth = [...c.growth].sort((a, b) => (a.date < b.date ? 1 : -1))
  d.weight_kg = num(growth.find((g) => num(g.weight_kg) !== undefined)?.weight_kg) ?? num(p?.weight)
  d.height_cm = num(growth.find((g) => num(g.height_cm) !== undefined)?.height_cm) ?? num(p?.height)
  const cr = [...c.labs].filter((l) => isCreatinineTest(l.test) && num(l.value) !== undefined).sort((a, b) => (a.date < b.date ? 1 : -1))[0]
  d.scr_mg_dl = num(cr?.value)
  if (d.age_years !== undefined && d.sex && d.height_cm && d.scr_mg_dl) {
    const e = C.egfr({ age_years: d.age_years, sex: d.sex, height_cm: d.height_cm, scr_mg_dl: d.scr_mg_dl }) as { ckid_u25_creatinine?: { egfr: number } }
    d.egfr = e.ckid_u25_creatinine?.egfr
  }
  const meds = c.meds.filter((m) => m.active !== false).map((m) => [m.name, m.dose, m.route, m.freq].filter(Boolean).join(' ').trim()).filter(Boolean)
  if (meds.length) d.medications = meds
  for (const k of Object.keys(d) as (keyof PatientDefaults)[]) if (d[k] === undefined) delete d[k]
  return d
}

/** Load the chart rows for one patient (RLS: the user's own patient only). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadPatientDefaults(db: any, patientId: string): Promise<PatientDefaults> {
  const [p, g, l, m] = await Promise.all([
    db.from('patients').select('age, sex, dob, weight, height').eq('id', patientId).maybeSingle(),
    db.from('growth_entries').select('date, weight_kg, height_cm').eq('patient_id', patientId).order('date', { ascending: false }).limit(20),
    db.from('lab_entries').select('date, test, value').eq('patient_id', patientId).order('date', { ascending: false }).limit(300),
    db.from('medications').select('name, dose, route, freq, active').eq('patient_id', patientId),
  ])
  return defaultsFromChart({ patient: p.data ?? null, growth: g.data ?? [], labs: l.data ?? [], meds: m.data ?? [] })
}

/** One line for the model: what the calculators will auto-fill (numbers + drug names only). */
export function defaultsLine(d: PatientDefaults): string {
  const parts: string[] = []
  if (d.age_years !== undefined) parts.push(`age ${d.age_years} y`)
  if (d.sex) parts.push(`sex ${d.sex}`)
  if (d.weight_kg !== undefined) parts.push(`weight ${d.weight_kg} kg`)
  if (d.height_cm !== undefined) parts.push(`height ${d.height_cm} cm`)
  if (d.scr_mg_dl !== undefined) parts.push(`latest SCr ${d.scr_mg_dl} mg/dL`)
  if (d.egfr !== undefined) parts.push(`eGFR (CKiD U25) ${d.egfr}`)
  if (!parts.length && !d.medications?.length) return ''
  return `CALCULATOR INPUTS FROM THE CHART (auto-filled into the peds-KB tools when you leave them out): ${parts.join(', ')}${d.medications?.length ? `\nActive medications: ${d.medications.join('; ')}` : ''}`
}

/** Fill only the arguments the model left out. Pure. */
export function prefill(name: string, args: Record<string, unknown>, d: PatientDefaults): Record<string, unknown> {
  const a = { ...args }
  const set = (k: string, v: unknown) => {
    if (v !== undefined && (a[k] === undefined || a[k] === null || a[k] === '')) a[k] = v
  }
  const age = () => {
    if (a.age_days === undefined) set('age_years', d.age_years)
  }
  switch (name) {
    case 'egfr_calculate':
      set('age_years', d.age_years); set('sex', d.sex); set('height_cm', d.height_cm); set('scr_mg_dl', d.scr_mg_dl)
      break
    case 'body_size':
      set('weight_kg', d.weight_kg); set('height_cm', d.height_cm)
      break
    case 'fluid_calculate':
      set('weight_kg', d.weight_kg)
      break
    case 'renal_electrolyte_calculate':
      set('weight_kg', d.weight_kg)
      break
    case 'growth_assess':
      set('sex', d.sex); age(); set('weight_kg', d.weight_kg); set('height_cm', d.height_cm)
      break
    case 'dose_calculate':
      set('weight_kg', d.weight_kg); set('egfr', d.egfr)
      break
    case 'prescription_draft':
      set('weight_kg', d.weight_kg)
      break
    case 'lab_interpret':
      set('sex', d.sex); age(); set('height_cm', d.height_cm); set('weight_kg', d.weight_kg)
      break
    case 'development_check':
      if (d.age_years !== undefined) set('age_months', Math.round(d.age_years * 12 * 10) / 10)
      break
  }
  return a
}

// ------------------------------------------------------------------ citations
const KIND_FA: Record<string, string> = {
  center_protocol: 'پروتکل مرکز',
  domestic_protocol: 'پروتکل کشوری',
  pharmacopoeia: 'فارماکوپه',
  guideline: 'گایدلاین',
  book: 'کتاب',
}
interface KbHit { source?: string; kind?: string; chapter?: string; heading?: string; pages?: string | null; text?: string }

function regHit(reg: Registry, h: KbHit): string {
  const pages = h.pages ? ` · ص ⁦${h.pages}⁩` : ''
  return reg.add({
    key: `kb|${h.source}|${h.chapter}|${h.heading}|${h.pages}`,
    kind: 'lib',
    label: `${h.source ?? 'منبع'} · ${KIND_FA[h.kind ?? ''] ?? h.kind ?? ''}${pages}`,
    heading: String(h.heading ?? h.chapter ?? ''),
    chapterId: null,
    anchor: null,
    text: String(h.text ?? '').slice(0, 2500),
  })
}
function tagHits(reg: Registry, hits: unknown): unknown {
  return Array.isArray(hits) ? hits.map((h) => ({ id: regHit(reg, h as KbHit), ...(h as object) })) : hits
}
function tagDrugRefs(reg: Registry, refs: unknown): unknown {
  if (!Array.isArray(refs)) return refs
  return refs.map((r) => {
    const d = r as { medication?: string; citation?: string; monograph?: string; pediatric_dose?: string; max_dose?: string }
    const id = reg.add({
      key: `kbdrug|${d.medication}|${d.citation}`,
      kind: 'drug',
      label: `${d.citation || 'جدول دارویی Nephron'} · ${d.medication ?? ''}`,
      heading: String(d.medication ?? ''),
      chapterId: null,
      anchor: null,
      text: String(d.monograph ?? [d.pediatric_dose, d.max_dose].filter(Boolean).join('\n')).slice(0, 2500),
    })
    return { id, ...(r as object) }
  })
}

const CALCULATORS = new Set(['egfr_calculate', 'body_size', 'fluid_calculate', 'renal_electrolyte_calculate', 'growth_assess', 'dose_calculate', 'prescription_draft', 'lab_interpret', 'development_check'])

/** Add [S#] ids to everything citable in a tool result. */
export function registerKbOutput(name: string, out: unknown, reg: Registry): unknown {
  if (!out || typeof out !== 'object') return out
  const o = { ...(out as Record<string, unknown>) }
  if (name === 'kb_search') o.results = tagHits(reg, o.results)
  if (name === 'drug_lookup') {
    o.reference = tagDrugRefs(reg, o.reference)
    o.protocol_hits = tagHits(reg, o.protocol_hits)
  }
  if (name === 'dose_calculate' && o.reference_for_check) o.reference_for_check = (tagDrugRefs(reg, [o.reference_for_check]) as unknown[])[0]
  if (name === 'lab_interpret') o.reference_excerpts = tagHits(reg, o.reference_excerpts)
  if (name === 'development_check') o.textbook = tagHits(reg, o.textbook)
  if (name === 'order_set') o.protocol_text = tagHits(reg, o.protocol_text)
  if (CALCULATORS.has(name)) {
    // the arithmetic itself, citable as «محاسبه‌گر Nephron» (never as a clinical source)
    o.calculation_id = reg.add({
      key: `calc|${name}|${JSON.stringify(out).slice(0, 400)}`,
      kind: 'lib',
      label: `محاسبه‌گر پایگاه دانش اطفال · ${name}`,
      heading: 'arithmetic only — verify against the cited source',
      chapterId: null,
      anchor: null,
      text: JSON.stringify(out).slice(0, 2500),
    })
  }
  return o
}

// ------------------------------------------------------------------ run
export interface KbToolCtx {
  db: KbDb
  owner: string
  reg: Registry
  defaults: PatientDefaults | null
  step: (t: string) => void
  /** scrub identifiers out of text that goes back to the model */
  scrub: (text: string) => string
}

const STEP_FA: Record<string, string> = {
  kb_search: 'پایگاه دانش اطفال',
  drug_lookup: 'دارو (IDL)',
  dose_calculate: 'محاسبه دوز',
  prescription_draft: 'پیش‌نویس نسخه',
  egfr_calculate: 'eGFR',
  body_size: 'BSA/BMI',
  fluid_calculate: 'مایعات',
  renal_electrolyte_calculate: 'الکترولیت/کلیه',
  growth_assess: 'رشد WHO',
  development_check: 'تکامل',
  lab_interpret: 'تفسیر آزمایش',
  order_set: 'دستورات',
}

export async function runPedsKbTool(name: string, rawArgs: unknown, ctx: KbToolCtx): Promise<unknown> {
  let args: Record<string, unknown> = rawArgs && typeof rawArgs === 'object' ? { ...(rawArgs as Record<string, unknown>) } : {}
  if (ctx.defaults) args = prefill(name, args, ctx.defaults)
  const hint = String(args.query ?? args.drug ?? args.condition ?? '').slice(0, 40)
  ctx.step(`${STEP_FA[name] ?? name}${hint ? `: ${hint}` : ''}`)
  const out = await runKbTool(name, args, { sb: ctx.db, owner: ctx.owner })
  const tagged = registerKbOutput(name, out, ctx.reg)
  const auto = ctx.defaults ? Object.keys(args).filter((k) => rawArgs && typeof rawArgs === 'object' && !(k in (rawArgs as object))) : []
  const result = auto.length ? { ...(tagged as object), auto_filled_from_chart: auto } : tagged
  return deepScrub(result, ctx.scrub)
}

/** Scrub every string value (never numbers or keys, so the JSON shape stays valid). */
export function deepScrub(v: unknown, scrub: (t: string) => string): unknown {
  if (typeof v === 'string') return scrub(v)
  if (Array.isArray(v)) return v.map((x) => deepScrub(x, scrub))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, deepScrub(x, scrub)]))
  return v
}
