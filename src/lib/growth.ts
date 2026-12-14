// Growth (height/weight/head circumference) and blood pressure percentile
// calculations for pediatric patients.
//
// Growth references (chosen per device in the Growth tab, see GrowthReference):
//  - 'who' (default): WHO Child Growth Standards (2006) for birth-24 months
//    (head circumference to 36 months), CDC 2000 for 2-20 years -- the
//    WHO-then-CDC handoff at 24 months that CDC itself recommends.
//  - 'cdc': CDC 2000 throughout -- birth-24 months from the CDC infant tables
//    (head circumference to 36 months), then CDC 2-20 years. This is what the
//    clinic's printed paper growth charts show (percentiles 3-10-25-50-75-90-97).
// BP reference: 2017 AAP Clinical Practice Guideline (Flynn et al., Pediatrics
// 2017;140(3):e20171904), Tables 3 & 4 (ages 1-<13, by height percentile) and
// the simplified fixed thresholds the same guideline gives for ages >=13.
import { toGregorianIso } from './admissionDate'
import { WHO_WEIGHT_FOR_AGE, WHO_LENGTH_FOR_AGE, WHO_HEAD_CIRCUMFERENCE_FOR_AGE, type LmsPoint } from './growthData/who'
import { CDC_STATURE_FOR_AGE, CDC_WEIGHT_FOR_AGE } from './growthData/cdc'
import {
  CDC_INFANT_HEAD_CIRCUMFERENCE_FOR_AGE,
  CDC_INFANT_LENGTH_FOR_AGE,
  CDC_INFANT_WEIGHT_FOR_AGE,
} from './growthData/cdcInfant'
import { BP_TABLE_2017, HEIGHT_PERCENTILE_COLUMNS, type BpTableRow } from './growthData/bpFlynn2017'

export type Sex = 'M' | 'F'

/** Which growth reference to use under 2 years: WHO 2006 (default) or CDC 2000 (the clinic's paper charts). */
export type GrowthReference = 'who' | 'cdc'

export const GROWTH_REFERENCE_LABEL: Record<GrowthReference, string> = {
  who: 'WHO 2006',
  cdc: 'CDC 2000 · چارت مرکز',
}

export function normalizeSex(sex: string | null | undefined): Sex | null {
  if (!sex) return null
  const s = sex.trim().toLowerCase()
  if (/^(m|male|boy|پسر|مرد)/.test(s)) return 'M'
  if (/^(f|female|girl|دختر|زن)/.test(s)) return 'F'
  return null
}

const DAYS_PER_MONTH = 30.4375

// DOB is often stored as a Shamsi date ("1399-04-22"); both dates are
// converted to Gregorian first, or the age would come out ~620 years.
export function ageInMonths(dob: string, onDate: string): number | null {
  const birth = new Date(toGregorianIso(dob))
  const on = new Date(toGregorianIso(onDate))
  if (Number.isNaN(birth.getTime()) || Number.isNaN(on.getTime())) return null
  const days = (on.getTime() - birth.getTime()) / (1000 * 60 * 60 * 24)
  if (days < 0) return null
  return days / DAYS_PER_MONTH
}

export function ageInYears(dob: string, onDate: string): number | null {
  const m = ageInMonths(dob, onDate)
  return m == null ? null : m / 12
}

// --- LMS math (used for WHO/CDC growth percentiles) ---

function erf(x: number): number {
  const sign = x < 0 ? -1 : 1
  const ax = Math.abs(x)
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911
  const t = 1 / (1 + p * ax)
  const y = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-ax * ax)
  return sign * y
}

function normalCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2))
}

function lmsZ(value: number, L: number, M: number, S: number): number {
  if (Math.abs(L) < 1e-9) return Math.log(value / M) / S
  return (Math.pow(value / M, L) - 1) / (L * S)
}

function interpolateLms(table: LmsPoint[], ageMonths: number): LmsPoint {
  if (ageMonths <= table[0].m) return table[0]
  const last = table[table.length - 1]
  if (ageMonths >= last.m) return last
  for (let i = 0; i < table.length - 1; i++) {
    const a = table[i]
    const b = table[i + 1]
    if (ageMonths >= a.m && ageMonths <= b.m) {
      const f = b.m === a.m ? 0 : (ageMonths - a.m) / (b.m - a.m)
      return { m: ageMonths, L: a.L + (b.L - a.L) * f, M: a.M + (b.M - a.M) * f, S: a.S + (b.S - a.S) * f }
    }
  }
  return last
}

function percentileFor(value: number, table: LmsPoint[], ageMonths: number): number {
  const { L, M, S } = interpolateLms(table, ageMonths)
  const z = lmsZ(value, L, M, S)
  return normalCdf(z) * 100
}

const WHO_CDC_HANDOFF_MONTHS = 24

function weightTable(ageMonths: number, sex: Sex, ref: GrowthReference): LmsPoint[] {
  if (ageMonths >= WHO_CDC_HANDOFF_MONTHS) return CDC_WEIGHT_FOR_AGE[sex]
  return ref === 'cdc' ? CDC_INFANT_WEIGHT_FOR_AGE[sex] : WHO_WEIGHT_FOR_AGE[sex]
}

function heightTable(ageMonths: number, sex: Sex, ref: GrowthReference): LmsPoint[] {
  if (ageMonths >= WHO_CDC_HANDOFF_MONTHS) return CDC_STATURE_FOR_AGE[sex]
  return ref === 'cdc' ? CDC_INFANT_LENGTH_FOR_AGE[sex] : WHO_LENGTH_FOR_AGE[sex]
}

export function weightForAgePercentile(weightKg: number, ageMonths: number, sex: Sex, ref: GrowthReference = 'who'): number {
  return percentileFor(weightKg, weightTable(ageMonths, sex, ref), ageMonths)
}

export function heightForAgePercentile(heightCm: number, ageMonths: number, sex: Sex, ref: GrowthReference = 'who'): number {
  return percentileFor(heightCm, heightTable(ageMonths, sex, ref), ageMonths)
}

const HEAD_CIRC_MAX_MONTHS = 36

// Both head-circumference references (WHO and CDC infant) cover birth-36
// months; beyond that head circumference is not routinely tracked, so this
// returns null rather than extrapolating.
export function headCircumferenceForAgePercentile(
  hcCm: number,
  ageMonths: number,
  sex: Sex,
  ref: GrowthReference = 'who'
): number | null {
  if (ageMonths > HEAD_CIRC_MAX_MONTHS) return null
  const table = ref === 'cdc' ? CDC_INFANT_HEAD_CIRCUMFERENCE_FOR_AGE[sex] : WHO_HEAD_CIRCUMFERENCE_FOR_AGE[sex]
  return percentileFor(hcCm, table, ageMonths)
}

export function percentileLabel(pct: number): string {
  if (pct < 0.1) return '<0.1st percentile'
  if (pct < 1) return '<1st percentile'
  if (pct < 3) return '<3rd percentile'
  if (pct > 99.9) return '>99.9th percentile'
  if (pct > 99) return '>99th percentile'
  if (pct > 97) return '>97th percentile'
  const rounded = Math.round(pct)
  const suffix = rounded % 10 === 1 && rounded !== 11 ? 'st' : rounded % 10 === 2 && rounded !== 12 ? 'nd' : rounded % 10 === 3 && rounded !== 13 ? 'rd' : 'th'
  return `${rounded}${suffix} percentile`
}

export function isLowPercentile(pct: number): boolean {
  return pct < 3
}

export function isHighPercentile(pct: number): boolean {
  return pct > 97
}

// --- Reference percentile curves (for charting) ---
// Reverses the LMS transform to get the measurement value at a fixed
// percentile, for the standard growth-chart bands: WHO-style 3/15/50/85/97,
// or the paper CDC charts' 3/10/25/50/75/90/97.

export type GrowthMeasurement = 'weight' | 'height' | 'headCirc'

export const REFERENCE_PERCENTILES = [3, 15, 50, 85, 97] as const
export const CDC_CHART_PERCENTILES = [3, 10, 25, 50, 75, 90, 97] as const

export function referencePercentiles(ref: GrowthReference): readonly number[] {
  return ref === 'cdc' ? CDC_CHART_PERCENTILES : REFERENCE_PERCENTILES
}

// Standard-normal quantiles for each charted percentile.
const PERCENTILE_Z: Record<number, number> = {
  3: -1.8808,
  10: -1.2816,
  15: -1.0364,
  25: -0.6745,
  50: 0,
  75: 0.6745,
  85: 1.0364,
  90: 1.2816,
  97: 1.8808,
}

function valueAtZ(L: number, M: number, S: number, z: number): number {
  if (Math.abs(L) < 1e-9) return M * Math.exp(S * z)
  return M * Math.pow(1 + L * S * z, 1 / L)
}

export interface ReferenceCurvePoint {
  ageMonths: number
  values: Record<number, number>
}

function referenceTableFor(measurement: GrowthMeasurement, sex: Sex, ref: GrowthReference): LmsPoint[] {
  if (measurement === 'headCirc')
    return ref === 'cdc' ? CDC_INFANT_HEAD_CIRCUMFERENCE_FOR_AGE[sex] : WHO_HEAD_CIRCUMFERENCE_FOR_AGE[sex]
  const infantTable =
    ref === 'cdc'
      ? measurement === 'weight'
        ? CDC_INFANT_WEIGHT_FOR_AGE[sex]
        : CDC_INFANT_LENGTH_FOR_AGE[sex]
      : measurement === 'weight'
        ? WHO_WEIGHT_FOR_AGE[sex]
        : WHO_LENGTH_FOR_AGE[sex]
  const cdcTable = measurement === 'weight' ? CDC_WEIGHT_FOR_AGE[sex] : CDC_STATURE_FOR_AGE[sex]
  const infantPart = infantTable.filter((p) => p.m < WHO_CDC_HANDOFF_MONTHS)
  return [...infantPart, ...cdcTable]
}

export function buildReferenceCurve(measurement: GrowthMeasurement, sex: Sex, ref: GrowthReference = 'who'): ReferenceCurvePoint[] {
  const table = referenceTableFor(measurement, sex, ref)
  return table.map((p) => {
    const values: Record<number, number> = {}
    for (const pct of referencePercentiles(ref)) {
      values[pct] = valueAtZ(p.L, p.M, p.S, PERCENTILE_Z[pct])
    }
    return { ageMonths: p.m, values }
  })
}

// --- Growth faltering / failure-to-thrive screening ---
// Based on commonly used pediatric FTT screening criteria: weight-for-age
// persistently below the 5th percentile, or a downward crossing of roughly
// two major percentile channels (~1 SD) between visits.
export interface GrowthFalteringFlag {
  reason: 'low_weight_for_age' | 'downward_crossing'
  message: string
}

export function detectGrowthFaltering(
  points: Array<{ date: string; weightKg: number; ageMonths: number }>,
  sex: Sex,
  ref: GrowthReference = 'who'
): GrowthFalteringFlag[] {
  if (points.length === 0) return []
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date))
  const zScored = sorted.map((p) => {
    const { L, M, S } = interpolateLms(weightTable(p.ageMonths, sex, ref), p.ageMonths)
    return { ...p, z: lmsZ(p.weightKg, L, M, S) }
  })

  const flags: GrowthFalteringFlag[] = []
  const latest = zScored[zScored.length - 1]
  if (normalCdf(latest.z) * 100 < 5) {
    flags.push({
      reason: 'low_weight_for_age',
      message: 'Weight-for-age below the 5th percentile — consider failure-to-thrive evaluation.',
    })
  }

  for (let i = 1; i < zScored.length; i++) {
    const drop = zScored[i - 1].z - zScored[i].z
    if (drop >= 1.0) {
      flags.push({
        reason: 'downward_crossing',
        message: `Significant downward percentile crossing in weight (${percentileLabel(normalCdf(zScored[i - 1].z) * 100)} → ${percentileLabel(normalCdf(zScored[i].z) * 100)}) — possible growth faltering.`,
      })
      break
    }
  }

  return flags
}

// --- Blood pressure percentile (2017 AAP guideline) ---

export type BpCategory = 'normal' | 'elevated' | 'stage1' | 'stage2' | 'indeterminate'

export interface BpAssessment {
  category: BpCategory
  label: string
  note: string
  p90?: { sbp: number; dbp: number }
  p95?: { sbp: number; dbp: number }
}

function interpolateHeightColumn(values: number[], heightPercentile: number): number {
  const cols = HEIGHT_PERCENTILE_COLUMNS
  const hp = Math.min(95, Math.max(5, heightPercentile))
  for (let i = 0; i < cols.length - 1; i++) {
    if (hp >= cols[i] && hp <= cols[i + 1]) {
      const f = (hp - cols[i]) / (cols[i + 1] - cols[i])
      return values[i] + (values[i + 1] - values[i]) * f
    }
  }
  return values[values.length - 1]
}

function findBpRow(table: BpTableRow[], age: number, p: 50 | 90 | 95): BpTableRow | undefined {
  return table.find((r) => r.age === age && r.p === p)
}

function bpThresholds(ageYears: number, sex: Sex, heightPercentile: number) {
  const ageRow = Math.min(12, Math.max(1, Math.floor(ageYears)))
  const table = BP_TABLE_2017[sex]
  const row90 = findBpRow(table, ageRow, 90)
  const row95 = findBpRow(table, ageRow, 95)
  if (!row90 || !row95) return null
  return {
    sbp90: interpolateHeightColumn(row90.sbp, heightPercentile),
    dbp90: interpolateHeightColumn(row90.dbp, heightPercentile),
    sbp95: interpolateHeightColumn(row95.sbp, heightPercentile),
    dbp95: interpolateHeightColumn(row95.dbp, heightPercentile),
  }
}

// 50th-percentile SBP/DBP for age and sex from the AAP 2017 table, read at the
// 50th height-percentile column (age only, as the LUS thesis protocol
// specifies). Ages above 17 use the 17-year row; below 1 year there is no row.
export function bp50thPercentileForAgeSex(ageYears: number, sex: Sex): { sbp: number; dbp: number } | null {
  if (!(ageYears >= 1)) return null
  const ageRow = Math.min(17, Math.floor(ageYears))
  const row = findBpRow(BP_TABLE_2017[sex], ageRow, 50)
  if (!row) return null
  const col = HEIGHT_PERCENTILE_COLUMNS.indexOf(50)
  return { sbp: row.sbp[col], dbp: row.dbp[col] }
}

export interface BpReferenceCurvePoint {
  ageYears: number
  sbp50: number
  dbp50: number
  sbp90: number
  dbp90: number
  sbp95: number
  dbp95: number
}

// Builds SBP/DBP reference curves (50th/90th/95th percentile) by age from the
// 2017 AAP table, at a fixed height percentile — since BP thresholds in
// children depend on height as well as age/sex. Only covers ages 1-17 (the
// AAP table's range); age >=13 categorization elsewhere in this app instead
// uses the guideline's simplified fixed adult-style cutoffs, but the true
// height-percentile-based values from the table are more informative for a
// chart and are used here across the full range for a continuous curve.
export function buildBpReferenceCurve(sex: Sex, heightPercentile: number): BpReferenceCurvePoint[] {
  const table = BP_TABLE_2017[sex]
  const ages = Array.from(new Set(table.map((r) => r.age))).sort((a, b) => a - b)
  return ages
    .map((age) => {
      const row50 = findBpRow(table, age, 50)
      const row90 = findBpRow(table, age, 90)
      const row95 = findBpRow(table, age, 95)
      if (!row50 || !row90 || !row95) return null
      return {
        ageYears: age,
        sbp50: interpolateHeightColumn(row50.sbp, heightPercentile),
        dbp50: interpolateHeightColumn(row50.dbp, heightPercentile),
        sbp90: interpolateHeightColumn(row90.sbp, heightPercentile),
        dbp90: interpolateHeightColumn(row90.dbp, heightPercentile),
        sbp95: interpolateHeightColumn(row95.sbp, heightPercentile),
        dbp95: interpolateHeightColumn(row95.dbp, heightPercentile),
      }
    })
    .filter((p): p is BpReferenceCurvePoint => p !== null)
}

export function assessBloodPressure(
  sbp: number,
  dbp: number,
  ageYears: number,
  sex: Sex,
  heightPercentile: number | null
): BpAssessment {
  if (ageYears < 1) {
    return {
      category: 'indeterminate',
      label: 'Not applicable',
      note: 'AAP percentile tables start at age 1 year.',
    }
  }

  if (ageYears >= 13) {
    // AAP 2017 gives fixed adult-style thresholds for adolescents >=13,
    // no height percentile needed.
    if (sbp >= 140 || dbp >= 90) return { category: 'stage2', label: 'Stage 2 hypertension', note: '≥140/90 mmHg (age ≥13)' }
    if (sbp >= 130 || dbp >= 80) return { category: 'stage1', label: 'Stage 1 hypertension', note: '130-139/80-89 mmHg (age ≥13)' }
    if (sbp >= 120) return { category: 'elevated', label: 'Elevated BP', note: '120-129/<80 mmHg (age ≥13)' }
    return { category: 'normal', label: 'Normal BP', note: '<120/80 mmHg (age ≥13)' }
  }

  const hp = heightPercentile ?? 50
  const th = bpThresholds(ageYears, sex, hp)
  if (!th) return { category: 'indeterminate', label: 'Unavailable', note: 'No reference row for this age.' }

  // AAP 2017: Stage 1/2 cutoffs use whichever is lower — the height-based
  // percentile threshold or the fixed adult-style number — as a safety cap
  // for tall children.
  const stage2Cut = { sbp: Math.min(th.sbp95 + 12, 140), dbp: Math.min(th.dbp95 + 12, 90) }
  const stage1Cut = { sbp: Math.min(th.sbp95, 130), dbp: Math.min(th.dbp95, 80) }

  const p90 = { sbp: Math.round(th.sbp90), dbp: Math.round(th.dbp90) }
  const p95 = { sbp: Math.round(th.sbp95), dbp: Math.round(th.dbp95) }

  if (sbp >= stage2Cut.sbp || dbp >= stage2Cut.dbp) {
    return { category: 'stage2', label: 'Stage 2 hypertension', note: `≥95th percentile + 12 mmHg (${p95.sbp + 12}/${p95.dbp + 12})`, p90, p95 }
  }
  if (sbp >= stage1Cut.sbp || dbp >= stage1Cut.dbp) {
    return { category: 'stage1', label: 'Stage 1 hypertension', note: `≥95th percentile (${p95.sbp}/${p95.dbp})`, p90, p95 }
  }
  if (sbp >= th.sbp90 || dbp >= th.dbp90) {
    return { category: 'elevated', label: 'Elevated BP', note: `≥90th percentile (${p90.sbp}/${p90.dbp})`, p90, p95 }
  }
  return { category: 'normal', label: 'Normal BP', note: `Below 90th percentile (${p90.sbp}/${p90.dbp})`, p90, p95 }
}

// BP as a percentile band for display next to the reading. The AAP 2017
// tables give the 50th/90th/95th percentiles only (plus the 95th + 12 mmHg
// stage-2 line), so a reading is placed in a band between them rather than
// given an exact percentile. Ages 13+ use the guideline's fixed cut-offs.
export interface BpBand {
  /** e.g. "<50th", "50–90th", "90–95th", "≥95th", "≥95th +12", or "≥120/80" style for 13+. */
  band: string
  category: BpCategory
  label: string
}

export function bpPercentileBand(
  sbp: number,
  dbp: number,
  ageYears: number,
  sex: Sex,
  heightPercentile: number | null
): BpBand | null {
  const a = assessBloodPressure(sbp, dbp, ageYears, sex, heightPercentile)
  if (a.category === 'indeterminate') return null
  if (ageYears >= 13) {
    const band = { normal: '<120/80', elevated: '120–129/<80', stage1: '130–139/80–89', stage2: '≥140/90' }[a.category]
    return { band, category: a.category, label: a.label }
  }
  if (a.category === 'stage2') return { band: '≥95th +12', category: a.category, label: a.label }
  if (a.category === 'stage1') return { band: '≥95th', category: a.category, label: a.label }
  if (a.category === 'elevated') return { band: '90–95th', category: a.category, label: a.label }
  const row = findBpRow(BP_TABLE_2017[sex], Math.min(12, Math.max(1, Math.floor(ageYears))), 50)
  if (!row) return { band: '<90th', category: a.category, label: a.label }
  const hp = heightPercentile ?? 50
  const s50 = interpolateHeightColumn(row.sbp, hp)
  const d50 = interpolateHeightColumn(row.dbp, hp)
  return { band: sbp < s50 && dbp < d50 ? '<50th' : '50–90th', category: a.category, label: a.label }
}
