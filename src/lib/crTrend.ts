// Creatinine trend for the patient list: the last few Cr results of each
// patient as a tiny sparkline. Only values recorded in the same unit as the
// latest one are drawn, so a unit change never shows up as a fake jump. No
// thresholds or reference ranges here — direction only.

import type { LabEntry } from '../types/domain'
import { trendOf, type Trend } from './handoff'

export interface CrPoint {
  date: string
  value: number
}

export interface CrSeries {
  points: CrPoint[]
  unit: string | null
  trend: Trend
}

export const CR_SPARK_POINTS = 6

const normUnit = (u: string | null | undefined) => (u ?? '').replace(/\s/g, '').toLowerCase()

/** patientId → last `max` creatinine results (oldest first). */
export function creatinineSeries(entries: LabEntry[], max = CR_SPARK_POINTS): Map<string, CrSeries> {
  const byPatient = new Map<string, LabEntry[]>()
  for (const e of entries) {
    if (e.test !== 'Creatinine' || typeof e.value !== 'number' || !Number.isFinite(e.value) || e.value <= 0) continue
    const list = byPatient.get(e.patientId) ?? []
    list.push(e)
    byPatient.set(e.patientId, list)
  }
  const out = new Map<string, CrSeries>()
  for (const [patientId, list] of byPatient) {
    list.sort((a, b) => a.date.localeCompare(b.date))
    const last = list[list.length - 1]
    const unit = normUnit(last.unit)
    const same = list.filter((e) => normUnit(e.unit) === unit).slice(-max)
    const points = same.map((e) => ({ date: e.date, value: e.value as number }))
    const prev = points.length > 1 ? points[points.length - 2].value : null
    out.set(patientId, { points, unit: last.unit ?? null, trend: trendOf(points[points.length - 1].value, prev) })
  }
  return out
}

/** SVG polyline coordinates for values in a w×h box (higher value = higher on screen). */
export function sparklineCoords(values: number[], w: number, h: number, pad = 2): Array<[number, number]> {
  if (values.length === 0) return []
  const min = Math.min(...values)
  const max = Math.max(...values)
  const innerW = w - pad * 2
  const innerH = h - pad * 2
  const step = values.length > 1 ? innerW / (values.length - 1) : 0
  return values.map((v, i) => {
    const x = values.length > 1 ? pad + i * step : w / 2
    const y = max === min ? h / 2 : pad + innerH - ((v - min) / (max - min)) * innerH
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
  })
}
