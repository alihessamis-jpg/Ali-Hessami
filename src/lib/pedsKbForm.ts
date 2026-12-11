// Form helpers for «پایگاه دانش اطفال» (field definitions → tool arguments, labels).
import type { Availability, IdlProduct } from './api/pedsKb'
import type { GrowthEntry, Patient } from '../types/domain'
import { ageYearsAt } from './pedsKb'

export interface FieldDef {
  key: string
  label: string
  kind?: 'number' | 'sex' | 'text' | 'select' | 'bool'
  options?: { value: string; label: string }[]
  placeholder?: string
}
export type Values = Record<string, string>

/** Values → tool arguments: numbers parsed, blanks dropped. */
export function toArgs(defs: FieldDef[], values: Values): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const d of defs) {
    const raw = (values[d.key] ?? '').trim()
    if (raw === '') continue
    if (d.kind === 'sex' || d.kind === 'text' || d.kind === 'select') out[d.key] = raw
    else if (d.kind === 'bool') out[d.key] = raw === 'true'
    else {
      const n = Number(raw.replace(/[۰-۹]/g, (c) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(c))).replace('٫', '.'))
      if (Number.isFinite(n)) out[d.key] = n
    }
  }
  return out
}

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : typeof e === 'object' && e && 'message' in e ? String((e as { message: unknown }).message) : String(e)
}

export const AVAIL_FA: Record<Availability, string> = {
  listed: 'در فهرست',
  available: 'موجود',
  shortage: 'کمبود',
  unavailable: 'ناموجود',
}
export function strengthLabel(p: IdlProduct): string {
  if (p.strengthValue == null) return p.strengthText ?? '—'
  return `${p.strengthValue} ${p.strengthUnit ?? ''}${p.perVolumeMl ? ` / ${p.perVolumeMl} mL` : ''}`
}


export const isCreatinine = (test: string) => test === 'Creatinine'

/** Age (years) at a date: from DOB when known, else the chart's age field (latest only). */
export function ageAt(patient: Patient, date: string | null): number | null {
  if (patient.dob && date) return ageYearsAt(patient.dob, date)
  if (patient.dob) return ageYearsAt(patient.dob, new Date().toISOString().slice(0, 10))
  return patient.age ?? null
}
export function latestHeight(growth: GrowthEntry[], patient: Patient): number | null {
  const g = [...growth].filter((x) => x.heightCm != null).sort((a, b) => b.date.localeCompare(a.date))[0]
  return g?.heightCm ?? patient.height ?? null
}
export function latestWeight(growth: GrowthEntry[], patient: Patient): number | null {
  const g = [...growth].filter((x) => x.weightKg != null).sort((a, b) => b.date.localeCompare(a.date))[0]
  return g?.weightKg ?? patient.weight ?? null
}

