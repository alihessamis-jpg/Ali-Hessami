// «پایگاه دانش اطفال» — pure helpers for the browser.
//
// The calculators themselves are the shared module the peds-kb-mcp server and
// the assistant run (supabase/functions/_shared/peds-kb/calc.ts), re-exported
// here so the app shows exactly the same numbers.
import { toGregorianIso } from './admissionDate'
import * as C from '../../supabase/functions/_shared/peds-kb/calc.ts'

export { C }

// ------------------------------------------------------------------ source authority
export type KbKind = 'center_protocol' | 'domestic_protocol' | 'pharmacopoeia' | 'guideline' | 'book' | 'conference'
export const KB_KINDS: KbKind[] = ['center_protocol', 'domestic_protocol', 'pharmacopoeia', 'guideline', 'book', 'conference']
export const KB_KIND_FA: Record<KbKind, string> = {
  center_protocol: 'پروتکل مرکز',
  domestic_protocol: 'پروتکل کشوری',
  pharmacopoeia: 'فارماکوپه ایران',
  guideline: 'گایدلاین',
  book: 'کتاب مرجع',
  conference: 'اسلاید کنفرانس',
}

export interface KbHit {
  chunkId: string
  bookTitle: string
  kind: KbKind
  authority: number
  organization: string | null
  chapterTitle: string | null
  heading: string | null
  pageFrom: number | null
  pageTo: number | null
  snippet: string
  content: string
}

/** Group search hits by authority level, highest first; keeps the server's order inside a group. */
export function groupByAuthority(hits: KbHit[]): { kind: KbKind; hits: KbHit[] }[] {
  const out: { kind: KbKind; hits: KbHit[] }[] = []
  for (const k of KB_KINDS) {
    const h = hits.filter((x) => x.kind === k)
    if (h.length) out.push({ kind: k, hits: h })
  }
  const other = hits.filter((x) => !KB_KINDS.includes(x.kind))
  if (other.length) out.push({ kind: 'book', hits: other })
  return out
}

export function pagesLabel(from: number | null, to: number | null): string {
  if (from == null) return ''
  return to != null && to !== from ? `${from}–${to}` : String(from)
}

// ------------------------------------------------------------------ growth (WHO LMS)
export interface LmsRow {
  age_years: number
  l: number
  m: number
  s: number
}
export type GrowthRef = 'WHO2006' | 'WHO2007'
export type GrowthMeas = 'weight' | 'height' | 'bmi' | 'ofc'

/**
 * Interpolated L, M, S at `age` from rows of one (reference, measurement, sex)
 * table. Mirrors lms() in _shared/peds-kb/data.ts — including the WHO 2006
 * length/height seam at 2 y, which is never interpolated across.
 */
export function lmsAt(rows: LmsRow[], ref: GrowthRef, meas: GrowthMeas, age: number): { L: number; M: number; S: number } | null {
  let pool = rows
  const seam = ref === 'WHO2006' && (meas === 'height' || meas === 'bmi')
  if (seam) {
    pool = age < 2 ? rows.filter((r) => +r.age_years < 2) : rows.filter((r) => +r.age_years >= 2)
    age = age < 2 ? Math.min(age, 1.998631) : Math.max(age, 2.001369)
  }
  let a: LmsRow | undefined
  let b: LmsRow | undefined
  for (const r of pool) {
    const x = +r.age_years
    if (x <= age && (!a || x > +a.age_years)) a = r
    if (x >= age && (!b || x < +b.age_years)) b = r
  }
  if (!a || !b) return null
  if (+a.age_years === +b.age_years) return { L: +a.l, M: +a.m, S: +a.s }
  const t = (age - a.age_years) / (b.age_years - a.age_years)
  const f = (x: number, y: number) => +x + (+y - +x) * t
  return { L: f(a.l, b.l), M: f(a.m, b.m), S: f(a.s, b.s) }
}

export interface ZResult {
  value: number
  z: number
  percentile: number
  classification: string
}
/** Same arithmetic as growth_assess for one measurement. */
export function zFor(meas: GrowthMeas, x: number, p: { L: number; M: number; S: number }, ageYears: number): ZResult {
  const z = C.lmsZ(x, p.L, p.M, p.S, meas === 'weight' || meas === 'bmi')
  return { value: C.r(x, 1), z: C.r(z, 2), percentile: C.r(C.normCdf(z) * 100, 1), classification: C.classify(meas, z, ageYears) }
}

export const growthRef = (ageYears: number): GrowthRef => (ageYears < 5 ? 'WHO2006' : 'WHO2007')

/** Age in decimal years between two ISO dates. */
export function ageYearsAt(dob: string, at: string): number {
  // DOB may be stored as a Shamsi date; compare as Gregorian.
  return (new Date(toGregorianIso(at)).getTime() - new Date(toGregorianIso(dob)).getTime()) / (365.25 * 86400000)
}

// ------------------------------------------------------------------ eGFR under a creatinine
export interface EgfrRow {
  ckid: number | null
  bedside: number | null
  stage: string | null
}
/** eGFR (CKiD U25 + bedside Schwartz) and KDIGO G stage for one creatinine. */
export function egfrFor(ageYears: number | null, sex: 'M' | 'F' | null, heightCm: number | null, scr: number | null): EgfrRow | null {
  if (ageYears == null || !sex || !heightCm || !scr || scr <= 0) return null
  const e = C.egfr({ age_years: ageYears, sex, height_cm: heightCm, scr_mg_dl: scr }) as {
    ckid_u25_creatinine?: { egfr: number }
    bedside_schwartz?: { egfr: number }
    kdigo_gfr_category?: string
  }
  return {
    ckid: e.ckid_u25_creatinine?.egfr ?? null,
    bedside: e.bedside_schwartz?.egfr ?? null,
    stage: e.kdigo_gfr_category ? e.kdigo_gfr_category.split(' ')[0] : null,
  }
}

export function normSex(s: string | null | undefined): 'M' | 'F' | null {
  const t = String(s ?? '').trim().toLowerCase()
  if (/^(m|male|boy|پسر|مذکر)/.test(t)) return 'M'
  if (/^(f|female|girl|دختر|مونث|مؤنث)/.test(t)) return 'F'
  return null
}

// ------------------------------------------------------------------ lab panel → lab_interpret input
/** Latest panel: every numeric serum result from the most recent lab date (urine tests left out). */
export function latestPanel(entries: { date: string; test: string; value?: number | null; unit?: string | null }[]) {
  const serum = entries.filter((e) => e.value != null && Number.isFinite(e.value) && !/^urine|^u\s/i.test(e.test))
  if (!serum.length) return { date: null as string | null, results: [] as { analyte: string; value: number; unit?: string }[] }
  const date = serum.reduce((d, e) => (e.date > d ? e.date : d), serum[0].date)
  const seen = new Set<string>()
  const results: { analyte: string; value: number; unit?: string }[] = []
  for (const e of serum.filter((x) => x.date === date)) {
    const key = e.test.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    results.push({ analyte: key, value: e.value as number, ...(e.unit ? { unit: e.unit } : {}) })
  }
  return { date, results }
}

// ------------------------------------------------------------------ CSV
/** RFC-4180-ish CSV → rows of strings (quotes, escaped quotes, CRLF). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') q = false
      else cell += ch
    } else if (ch === '"') q = true
    else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((c) => c.trim() !== '')) rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  row.push(cell)
  if (row.some((c) => c.trim() !== '')) rows.push(row)
  return rows
}

export type ColType = 'text' | 'number' | 'int' | 'bool' | 'list' | 'json'
/** CSV (header row = column names) → typed objects for the given columns; unknown columns are ignored. */
export function csvToRecords(text: string, cols: Record<string, ColType>): { records: Record<string, unknown>[]; errors: string[] } {
  const rows = parseCsv(text)
  if (!rows.length) return { records: [], errors: ['فایل خالی است'] }
  const head = rows[0].map((h) => h.trim())
  const unknown = head.filter((h) => !(h in cols))
  const errors: string[] = unknown.length ? [`ستون‌های ناشناخته نادیده گرفته شد: ${unknown.join(', ')}`] : []
  const records: Record<string, unknown>[] = []
  rows.slice(1).forEach((r, i) => {
    const rec: Record<string, unknown> = {}
    head.forEach((h, j) => {
      const t = cols[h]
      if (!t) return
      const raw = (r[j] ?? '').trim()
      if (raw === '') return
      if (t === 'number' || t === 'int') {
        const n = Number(raw)
        if (!Number.isFinite(n)) errors.push(`ردیف ${i + 2}: «${h}» عدد نیست (${raw})`)
        else rec[h] = t === 'int' ? Math.round(n) : n
      } else if (t === 'bool') rec[h] = /^(1|true|yes|y|بله)$/i.test(raw)
      else if (t === 'list') rec[h] = raw.split(/[;|]/).map((x) => x.trim()).filter(Boolean)
      else if (t === 'json') {
        try {
          rec[h] = JSON.parse(raw)
        } catch {
          rec[h] = raw.split(/[;|]/).map((x) => x.trim()).filter(Boolean)
        }
      } else rec[h] = raw
    })
    if (Object.keys(rec).length) records.push(rec)
  })
  return { records, errors }
}

// ------------------------------------------------------------------ protocol PDF → chapter note
/**
 * Pages of extracted PDF text → a chapter note in the library's markdown
 * format: one `## …` section per page with a {p.N} marker, so the existing
 * chunk_note() trigger indexes it with page numbers like the other books.
 */
export function pagesToNote(pages: string[], firstPage = 1): string {
  return pages
    .map((t, i) => {
      const n = firstPage + i
      const body = t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
      return body ? `## صفحه ${n} {#p${n}}\n\n{p.${n}}\n\n${body}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

// ------------------------------------------------------------------ dose tool helpers
export interface ProductAmount {
  product: string
  give_ml?: number
  give_units?: number
  delivers?: number
  deviation_percent?: number
  availability?: string
  warning?: string
  skipped?: string
}
/** Rounding warning shown above 10 % — for liquids too (the shared tool only flags tablets). */
export function roundingWarning(x: ProductAmount): string | null {
  if (x.warning) return x.warning
  if (x.deviation_percent != null && Math.abs(x.deviation_percent) > 10) return `گرد کردن دوز را ${Math.abs(x.deviation_percent)}٪ تغییر می‌دهد`
  return null
}
