// «خلاصه‌ی ترخیص» (discharge summary), assembled only from what the clinician
// already recorded in the chart: diagnosis, admission date, the admission's
// key labs (first / peak / last), active medications and open follow-ups.
// Pure: no reference ranges, thresholds, doses or advice are added here.
// The page turns these sections into editable text the clinician reviews
// before printing.

import { schwartzEGFR } from './formulas'
import { HANDOFF_LABS, HANDOFF_LAB_SHORT, medLine } from './handoff'
import type { FollowUpItem, LabEntry, Medication, Patient, PatientReminder, ProgressNote } from '../types/domain'
import { admissionIso } from './admissionDate'

export interface DischargeLab {
  test: (typeof HANDOFF_LABS)[number]
  short: string
  unit: string | null
  first: { value: number; date: string }
  last: { value: number; date: string }
  /** highest value in the admission (Creatinine only), when above both first and last */
  peak: { value: number; date: string } | null
  count: number
}

export interface DischargeInput {
  patient: Patient
  labs: LabEntry[]
  meds: Medication[]
  reminders: PatientReminder[]
  followUps: FollowUpItem[]
  notes: ProgressNote[]
}

export interface DischargeSummary {
  admissionDate: string | null
  dischargeDate: string
  /** days in hospital counting both ends (null without an admission date) */
  lengthOfStay: number | null
  labs: DischargeLab[]
  /** Schwartz bedside eGFR at admission and discharge (Cr in mg/dL and a recorded height only) */
  egfr: { first: number; last: number; heightCm: number } | null
  meds: string[]
  followUp: string[]
  /** notes written during the admission, oldest first */
  notes: ProgressNote[]
}

const isMgDl = (unit: string | null | undefined) => !unit || unit.replace(/\s/g, '').toLowerCase() === 'mg/dl'

function utcDay(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 : null
}

export function lengthOfStay(admission: string | null | undefined, discharge: string): number | null {
  if (!admission) return null
  const a = utcDay(admission)
  const b = utcDay(discharge)
  if (a == null || b == null || b < a) return null
  return b - a + 1
}

/** Within the admission: from the admission date (inclusive) to the discharge date (inclusive). */
function inStay(date: string, admission: string | null, discharge: string): boolean {
  const d = date.slice(0, 10)
  if (admission && d < admission.slice(0, 10)) return false
  return d <= discharge
}

export function admissionLabs(entries: LabEntry[], admission: string | null, discharge: string): DischargeLab[] {
  const out: DischargeLab[] = []
  for (const test of HANDOFF_LABS) {
    const all = entries
      .filter((e) => e.test === test && typeof e.value === 'number' && Number.isFinite(e.value) && inStay(e.date, admission, discharge))
      .sort((a, b) => a.date.localeCompare(b.date))
    if (all.length === 0) continue
    // keep to the unit of the latest value: first/last in different units can't be compared
    const unit = all[all.length - 1].unit ?? null
    const series = all.filter((e) => (e.unit ?? null) === unit)
    const first = series[0]
    const last = series[series.length - 1]
    let peak: DischargeLab['peak'] = null
    if (test === 'Creatinine') {
      const top = series.reduce((m, e) => ((e.value as number) > (m.value as number) ? e : m), first)
      if ((top.value as number) > (first.value as number) && (top.value as number) > (last.value as number)) {
        peak = { value: top.value as number, date: top.date }
      }
    }
    out.push({
      test,
      short: HANDOFF_LAB_SHORT[test],
      unit,
      first: { value: first.value as number, date: first.date },
      last: { value: last.value as number, date: last.date },
      peak,
      count: series.length,
    })
  }
  return out
}

export function buildDischargeSummary(input: DischargeInput, dischargeDate: string): DischargeSummary {
  const { patient } = input
  const admission = admissionIso(patient.doa)
  const labs = admissionLabs(
    input.labs.filter((l) => l.patientId === patient.id),
    admission,
    dischargeDate,
  )
  const cr = labs.find((l) => l.test === 'Creatinine')
  const h = patient.height
  const egfr =
    cr && isMgDl(cr.unit) && h != null && h > 0 && cr.first.value > 0 && cr.last.value > 0
      ? { first: Math.round(schwartzEGFR(h, cr.first.value)), last: Math.round(schwartzEGFR(h, cr.last.value)), heightCm: h }
      : null
  const reminders = input.reminders
    .filter((r) => r.patientId === patient.id && !r.done)
    .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
    .map((r) => `${r.eventDate} — ${r.title}${r.note ? ` (${r.note})` : ''}`)
  const followUps = input.followUps
    .filter((f) => f.patientId === patient.id && !f.resolved)
    .sort((a, b) => a.orderedDate.localeCompare(b.orderedDate))
    .map((f) => `Pending: ${f.description}${f.orderedDate ? ` (ordered ${f.orderedDate})` : ''}`)
  return {
    admissionDate: admission,
    dischargeDate,
    lengthOfStay: lengthOfStay(admission, dischargeDate),
    labs,
    egfr,
    meds: input.meds
      .filter((m) => m.patientId === patient.id && m.active)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(medLine),
    followUp: [...reminders, ...followUps],
    notes: input.notes
      .filter((n) => n.patientId === patient.id && inStay(n.date, admission, dischargeDate))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }
}

/** One lab as a line: "Cr 1.8 → 0.6 mg/dL (peak 2.4 on 2026-12-03)". */
export function labLine(l: DischargeLab, fmtDate: (iso: string) => string = (d) => d): string {
  const unit = l.unit ? ` ${l.unit}` : ''
  const values =
    l.count === 1 ? `${l.last.value}${unit} (${fmtDate(l.last.date)})` : `${l.first.value} → ${l.last.value}${unit}`
  const peak = l.peak ? ` (peak ${l.peak.value} on ${fmtDate(l.peak.date)})` : ''
  return `${l.short} ${values}${peak}`
}

/** A progress note's assessment/plan as one line for the hospital course. */
export function noteCourseLine(n: ProgressNote, fmtDate: (iso: string) => string = (d) => d): string | null {
  const parts = [n.A, n.P].map((s) => (s ?? '').trim().replace(/\s+/g, ' ')).filter(Boolean)
  return parts.length ? `${fmtDate(n.date)}: ${parts.join(' — ')}` : null
}
