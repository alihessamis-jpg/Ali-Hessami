// «گزارش بیمار»: turns a chart's raw rows (labs, imaging, notes text) into the
// pieces of a printable clinical report — lab tables by date, trend series,
// a plain data summary (first → last, peak, nadir) and free-text blocks split
// into headings, bullets and warnings. Pure and deterministic: no reference
// ranges are invented here; a value is flagged high/low only against the ref
// text saved on that same lab row.

import type { LabEntry } from '../types/domain'
import { LAB_ALIASES } from './voiceLabs'

// ── test names ──────────────────────────────────────────────────────────────

const ALIAS_TO_CANON: Map<string, string> = (() => {
  const m = new Map<string, string>()
  for (const [canon, aliases] of Object.entries(LAB_ALIASES)) {
    m.set(canon.toLowerCase(), canon)
    for (const a of aliases) if (/^[a-z0-9 ]+$/i.test(a)) m.set(a.toLowerCase(), canon)
  }
  return m
})()

/** The app's test name for a stored one: «Hb», «Hemoglobin» → «Hemoglobin»; «VBG - HCO3» → «Bicarbonate». */
export function canonicalTest(test: string): string {
  const t = test.trim()
  const bare = t.replace(/^(vbg|abg|cbg)\s*[-–:]\s*/i, '')
  const hit = ALIAS_TO_CANON.get(bare.toLowerCase())
  if (hit) return hit
  if (/^pco2$/i.test(bare)) return 'pCO2'
  if (/^ph$/i.test(bare)) return 'pH'
  if (/^be(\s*\(.*\))?$/i.test(bare)) return 'BE'
  return bare
}

// ── categories (display order) ──────────────────────────────────────────────

const CATEGORY_ORDER = [
  'Renal function',
  'Electrolytes',
  'Blood Gas',
  'Minerals',
  'Chemistry',
  'Liver',
  'Lipids',
  'CBC',
  'Coagulation',
  'Inflammatory',
  'Iron studies',
  'Immunology',
  'Serology',
  'Endocrine',
  'Drug level',
  'Urinalysis',
  'Urine',
  'Microbiology',
  'CSF',
]

const CATEGORY_FA: Record<string, string> = {
  'Renal function': 'عملکرد کلیه',
  Electrolytes: 'الکترولیت‌ها',
  'Blood Gas': 'گاز خون',
  Minerals: 'املاح',
  Chemistry: 'بیوشیمی',
  Liver: 'کبد',
  Lipids: 'چربی‌ها',
  CBC: 'خون (CBC)',
  Coagulation: 'انعقاد',
  Inflammatory: 'التهابی',
  'Iron studies': 'آهن',
  Immunology: 'ایمونولوژی',
  Serology: 'سرولوژی',
  Endocrine: 'غدد',
  'Drug level': 'سطح دارو',
  Urinalysis: 'آزمایش ادرار',
  Urine: 'ادرار (کمّی)',
  Microbiology: 'میکروب‌شناسی',
  CSF: 'CSF',
}

function normCategory(c: string | null | undefined): string {
  if (!c) return 'سایر'
  const t = c.trim()
  if (/^blood gas$/i.test(t)) return 'Blood Gas'
  if (/^drug levels?$/i.test(t)) return 'Drug level'
  return t
}

export function categoryLabel(c: string): string {
  return CATEGORY_FA[c] ?? c
}

// ── reference-range flag (only from the row's own ref text) ─────────────────

/** 'hi' / 'lo' when the row's own ref text gives a range the value falls outside, else null. */
export function flagFromRef(value: number | null | undefined, ref: string | null | undefined): 'hi' | 'lo' | null {
  if (value == null || !ref) return null
  const r = ref.replace(/[٫,]/g, '.').replace(/\s+/g, ' ')
  const range = /(-?\d+(?:\.\d+)?)\s*[–—-]\s*(-?\d+(?:\.\d+)?)/.exec(r)
  if (range) {
    const lo = Number(range[1])
    const hi = Number(range[2])
    if (lo < hi) {
      if (value < lo) return 'lo'
      if (value > hi) return 'hi'
    }
    return null
  }
  const lt = /^\s*(?:<|≤|<=|up to)\s*(\d+(?:\.\d+)?)/i.exec(r)
  if (lt) return value > Number(lt[1]) ? 'hi' : null
  const gt = /^\s*(?:>|≥|>=)\s*(\d+(?:\.\d+)?)/.exec(r)
  if (gt) return value < Number(gt[1]) ? 'lo' : null
  return null
}

// ── lab tables ──────────────────────────────────────────────────────────────

export interface LabCell {
  text: string
  flag: 'hi' | 'lo' | null
}

export interface LabRow {
  test: string
  unit: string | null
  cells: Record<string, LabCell>
}

export interface LabTable {
  category: string
  dates: string[]
  rows: LabRow[]
}

function cellText(e: LabEntry): string {
  if (e.value != null) return formatNumber(e.value)
  return (e.valueText ?? '').trim()
}

/** Plain number display: integers as is, decimals without trailing zeros, large counts with a thousands mark. */
export function formatNumber(v: number): string {
  if (!Number.isFinite(v)) return String(v)
  if (Math.abs(v) >= 1000 && Number.isInteger(v)) return v.toLocaleString('en-US')
  return String(Math.round(v * 1000) / 1000)
}

/**
 * Lab rows → one table per category, dates as columns (oldest first), split
 * into chunks of `maxCols` dates so each table fits a phone or an A4 page.
 * Same test on the same day keeps the last row saved.
 */
export function buildLabTables(entries: LabEntry[], maxCols = 6): LabTable[] {
  const byCat = new Map<string, LabEntry[]>()
  for (const e of entries) {
    if (e.value == null && !(e.valueText ?? '').trim()) continue
    const c = normCategory(e.category)
    const list = byCat.get(c) ?? []
    list.push(e)
    byCat.set(c, list)
  }
  const cats = [...byCat.keys()].sort((a, b) => {
    const ia = CATEGORY_ORDER.indexOf(a)
    const ib = CATEGORY_ORDER.indexOf(b)
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b)
  })
  const out: LabTable[] = []
  for (const cat of cats) {
    const list = byCat.get(cat)!
    const dates = [...new Set(list.map((e) => e.date))].sort()
    const rowMap = new Map<string, LabRow>()
    for (const e of list) {
      const name = canonicalTest(e.test)
      const row = rowMap.get(name) ?? { test: name, unit: e.unit ?? null, cells: {} }
      if (!row.unit && e.unit) row.unit = e.unit
      const prev = row.cells[e.date]
      const text = cellText(e)
      // several rows of a free-text test on one day (e.g. two UAs) are joined
      row.cells[e.date] =
        prev && e.value == null && prev.text && prev.text !== text
          ? { text: `${prev.text} | ${text}`, flag: prev.flag }
          : { text, flag: flagFromRef(e.value, e.ref) }
      rowMap.set(name, row)
    }
    const rows = [...rowMap.values()]
    for (let i = 0; i < dates.length; i += maxCols) {
      const chunk = dates.slice(i, i + maxCols)
      const chunkRows = rows.filter((r) => chunk.some((d) => r.cells[d]))
      if (chunkRows.length) out.push({ category: cat, dates: chunk, rows: chunkRows })
    }
  }
  return out
}

// ── trends ──────────────────────────────────────────────────────────────────

export interface TrendPoint {
  date: string
  value: number
}

export interface TrendSeries {
  test: string
  label: string
  unit: string | null
  points: TrendPoint[]
}

/** Tests charted in the report, in this order (app test names), with short labels. */
export const TREND_TESTS: Array<[string, string]> = [
  ['Creatinine', 'Cr'],
  ['BUN', 'BUN'],
  ['Sodium', 'Na'],
  ['Potassium', 'K'],
  ['Bicarbonate', 'HCO3'],
  ['pH', 'pH'],
  ['Hemoglobin', 'Hb'],
  ['Platelets', 'Plt'],
  ['WBC', 'WBC'],
  ['Albumin', 'Alb'],
  ['LDH', 'LDH'],
  ['CRP', 'CRP'],
  ['Calcium', 'Ca'],
  ['Phosphorus', 'P'],
  ['24h urine protein', 'Pr 24h'],
  ['UPCR', 'UPCR'],
  ['Tacrolimus level', 'FK level'],
]

/** WBC and platelets are saved either as counts (13400) or in thousands (13.4): chart them all as counts. */
const COUNT_TESTS = new Set(['WBC', 'Platelets'])
export function normalizeCount(test: string, value: number): number {
  return COUNT_TESTS.has(test) && value > 0 && value < 1000 ? value * 1000 : value
}

/**
 * One series per charted test with values on at least two days (one point
 * per day: the last saved). Ordered as TREND_TESTS; at most `limit` series.
 */
export function buildTrends(entries: LabEntry[], limit = 8): TrendSeries[] {
  const byTest = new Map<string, Map<string, LabEntry>>()
  for (const e of entries) {
    if (e.value == null || !Number.isFinite(e.value)) continue
    const name = canonicalTest(e.test)
    const m = byTest.get(name) ?? new Map<string, LabEntry>()
    m.set(e.date, e)
    byTest.set(name, m)
  }
  const out: TrendSeries[] = []
  for (const [test, label] of TREND_TESTS) {
    const m = byTest.get(test)
    if (!m || m.size < 2) continue
    const points = [...m.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, e]) => ({ date, value: normalizeCount(test, e.value as number) }))
    const unit = COUNT_TESTS.has(test) ? '/µL' : [...m.values()].find((e) => e.unit)?.unit ?? null
    out.push({ test, label, unit, points })
    if (out.length >= limit) break
  }
  return out
}

export interface TrendSummary {
  label: string
  unit: string | null
  first: TrendPoint
  last: TrendPoint
  peak: TrendPoint
  nadir: TrendPoint
  /** last vs first, as a share of first (0.25 = +25%); null when first is 0 */
  change: number | null
}

/** First → last, peak and nadir for each series: the factual line under the charts. */
export function summarizeTrends(series: TrendSeries[]): TrendSummary[] {
  return series.map((s) => {
    const first = s.points[0]
    const last = s.points[s.points.length - 1]
    let peak = first
    let nadir = first
    for (const p of s.points) {
      if (p.value > peak.value) peak = p
      if (p.value < nadir.value) nadir = p
    }
    const change = first.value !== 0 ? (last.value - first.value) / Math.abs(first.value) : null
    return { label: s.label, unit: s.unit, first, last, peak, nadir, change }
  })
}

// ── free text → blocks ──────────────────────────────────────────────────────

export type TextBlock =
  | { kind: 'heading'; text: string }
  | { kind: 'bullet'; text: string }
  | { kind: 'number'; n: number; text: string }
  | { kind: 'warn'; text: string }
  | { kind: 'para'; text: string }
  | { kind: 'key'; text: string }
  | { kind: 'table'; head: string[]; rows: string[][] }

const BULLET_RE = /^\s*(?:[•●◦▪\-–*]|\u2022)\s+/
const NUMBER_RE = /^\s*([0-9۰-۹]+)[.)٫]\s+/
const WARN_RE = /^\s*(?:⚠️?|❗|‼️?)\s*/

function persianToLatin(s: string): string {
  return s.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
}

/**
 * Splits a free-text field (a consult section, key points) into blocks. A
 * short line with no bullet that is followed by a bullet or numbered line,
 * or that ends in «:», is a heading. Markdown bold markers are dropped.
 */
export function parseTextBlocks(text: string | null | undefined): TextBlock[] {
  if (!text) return []
  const lines = text
    .replace(/\r/g, '')
    .split('\n')
    .map((l) => l.replace(/\*\*/g, '').replace(/^#+\s*/, '').trimEnd())
  const out: TextBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line.trim()) continue
    if (/^\s*\|/.test(line)) {
      // a pipe table: header row, optional |---| row, body rows
      const rowsRaw: string[] = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) rowsRaw.push(lines[i++])
      i--
      const cells = rowsRaw
        .filter((r) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r))
        .map((r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()))
      if (cells.length) out.push({ kind: 'table', head: cells[0], rows: cells.slice(1) })
      continue
    }
    if (/^\s*(?:✅|🔑)/.test(line)) {
      out.push({ kind: 'key', text: line.replace(/^\s*(?:✅|🔑)\s*/, '').trim() })
      continue
    }
    if (WARN_RE.test(line) && /^\s*(?:⚠|❗|‼)/.test(line)) {
      out.push({ kind: 'warn', text: line.replace(WARN_RE, '').replace(BULLET_RE, '').trim() })
      continue
    }
    if (BULLET_RE.test(line)) {
      const body = line.replace(BULLET_RE, '').trim()
      if (/^(?:⚠|❗|‼)/.test(body)) out.push({ kind: 'warn', text: body.replace(WARN_RE, '').trim() })
      else out.push({ kind: 'bullet', text: body })
      continue
    }
    const num = NUMBER_RE.exec(line)
    if (num) {
      out.push({ kind: 'number', n: Number(persianToLatin(num[1])), text: line.replace(NUMBER_RE, '').trim() })
      continue
    }
    const t = line.trim()
    const next = lines.slice(i + 1).find((l) => l.trim())
    const nextIsList = next != null && (BULLET_RE.test(next) || NUMBER_RE.test(next) || /^\s*\|/.test(next))
    if ((t.length <= 70 && nextIsList) || (t.length <= 70 && /[:：]$/.test(t))) {
      out.push({ kind: 'heading', text: t.replace(/[:：]$/, '') })
    } else {
      out.push({ kind: 'para', text: t })
    }
  }
  return out
}

// ── series written inline in free text («Na: 112 ← 116 ← 129») ─────────────

export interface InlineSeries {
  label: string
  values: number[]
}

const NUM = '(?:[0-9۰-۹]+(?:[.٫][0-9۰-۹]+)?)'
const ARROW = '\\s*(?:←|→|⟵|⟶|->|<-)\\s*'
const INLINE_RE = new RegExp(`([A-Za-z][A-Za-z0-9./ ]{0,18}?)\\s*[:：]?\\s*(${NUM}(?:${ARROW}${NUM}){1,})`, 'g')

/**
 * Numeric trends a note spells out with arrows, in the order typed (which is
 * the order they happened): «K: 3.0 ← 2.6 ← 2.8» → K [3, 2.6, 2.8]. Pairs
 * such as «T.bili / D.bili 2.61 / 1.00» are not series and are skipped.
 */
export function parseInlineSeries(text: string | null | undefined): InlineSeries[] {
  if (!text) return []
  const out: InlineSeries[] = []
  const seen = new Set<string>()
  for (const line of text.split('\n')) {
    for (const m of line.matchAll(INLINE_RE)) {
      const label = m[1].trim().replace(/[.:]$/, '')
      if (!label || /\//.test(label)) continue
      const values = m[2].split(new RegExp(ARROW)).map((v) => Number(persianToLatin(v).replace('٫', '.')))
      if (values.length < 2 || values.some((v) => !Number.isFinite(v))) continue
      const key = `${label}|${values.join(',')}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ label, values })
    }
  }
  return out
}

// ── splitting a consult field into report sections ──────────────────────────

/**
 * Takes the block that starts with a heading line matching `re` out of a
 * free-text field: the heading and the lines under it up to the first blank
 * line (`untilBlank`) or to the end. Returns that block's body and the rest.
 */
export function takeSection(
  text: string | null | undefined,
  re: RegExp,
  untilBlank: boolean,
): { section: string | null; rest: string } {
  if (!text) return { section: null, rest: '' }
  const lines = text.replace(/\r/g, '').split('\n')
  const start = lines.findIndex((l) => re.test(l.replace(/\*\*/g, '').replace(/^#+\s*/, '').trim()))
  if (start < 0) return { section: null, rest: text }
  let end = lines.length
  if (untilBlank) {
    const blank = lines.findIndex((l, i) => i > start && !l.trim())
    if (blank > 0) end = blank
  }
  const section = lines.slice(start + 1, end).join('\n').trim()
  const rest = [...lines.slice(0, start), ...lines.slice(end)].join('\n').trim()
  return { section: section || null, rest }
}
