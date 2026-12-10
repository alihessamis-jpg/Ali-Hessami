// «برگه‌ی تحویل بخش» (ward handoff): one compact block per active patient,
// built only from what the clinician already recorded — latest labs with the
// change since the previous value, active medications and open reminders.
// Pure: no clinical thresholds, ranges or doses are added here.

import { schwartzEGFR } from './formulas'
import type { LabEntry, Medication, Patient, PatientReminder } from '../types/domain'
import { admissionIso } from './admissionDate'

/** Labs shown on the sheet, in this order (names exactly as in labPresets). */
export const HANDOFF_LABS = ['Creatinine', 'Potassium', 'Sodium', 'Bicarbonate', 'Hemoglobin', 'Albumin'] as const

export const HANDOFF_LAB_SHORT: Record<(typeof HANDOFF_LABS)[number], string> = {
  Creatinine: 'Cr',
  Potassium: 'K',
  Sodium: 'Na',
  Bicarbonate: 'HCO3',
  Hemoglobin: 'Hb',
  Albumin: 'Alb',
}

export type Trend = 'up' | 'down' | 'same' | null

export interface HandoffLab {
  test: (typeof HANDOFF_LABS)[number]
  short: string
  value: number
  unit: string | null
  date: string
  previous: number | null
  trend: Trend
}

export interface HandoffReminder {
  id: string
  title: string
  eventDate: string
  /** before today */
  overdue: boolean
}

export interface HandoffPatient {
  patient: Patient
  /** hospital day, counting the admission day as day 1 (null without a DOA) */
  hospitalDay: number | null
  labs: HandoffLab[]
  /** Schwartz bedside eGFR from the latest Cr; only when Cr is in mg/dL and a height is recorded */
  egfr: number | null
  meds: Medication[]
  reminders: HandoffReminder[]
}

function isoToUtcDay(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso)
  if (!m) return null
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000
}

export function hospitalDay(doa: string | null | undefined, today: string): number | null {
  const iso = admissionIso(doa)
  if (!iso) return null
  const a = isoToUtcDay(iso)
  const b = isoToUtcDay(today)
  if (a == null || b == null || b < a) return null
  return b - a + 1
}

export function trendOf(latest: number, previous: number | null): Trend {
  if (previous == null) return null
  if (latest > previous) return 'up'
  if (latest < previous) return 'down'
  return 'same'
}

const isMgDl = (unit: string | null | undefined) => !unit || unit.replace(/\s/g, '').toLowerCase() === 'mg/dl'

/** Latest numeric value of each handoff lab, with the one recorded before it. */
export function latestLabs(entries: LabEntry[]): HandoffLab[] {
  const out: HandoffLab[] = []
  for (const test of HANDOFF_LABS) {
    const series = entries
      .filter((e) => e.test === test && typeof e.value === 'number' && Number.isFinite(e.value))
      .sort((a, b) => a.date.localeCompare(b.date))
    if (series.length === 0) continue
    const last = series[series.length - 1]
    const prevEntry = series.length > 1 ? series[series.length - 2] : null
    // compare only like with like: a change of unit makes the trend meaningless
    const prev = prevEntry && (prevEntry.unit ?? null) === (last.unit ?? null) ? (prevEntry.value as number) : null
    out.push({
      test,
      short: HANDOFF_LAB_SHORT[test],
      value: last.value as number,
      unit: last.unit ?? null,
      date: last.date,
      previous: prev,
      trend: trendOf(last.value as number, prev),
    })
  }
  return out
}

export function buildHandoff(
  input: { patients: Patient[]; labs: LabEntry[]; meds: Medication[]; reminders: PatientReminder[] },
  today: string,
): HandoffPatient[] {
  return input.patients
    .map((patient) => {
      const labs = latestLabs(input.labs.filter((l) => l.patientId === patient.id))
      const cr = labs.find((l) => l.test === 'Creatinine')
      const egfr =
        cr && cr.value > 0 && isMgDl(cr.unit) && patient.height != null && patient.height > 0
          ? Math.round(schwartzEGFR(patient.height, cr.value))
          : null
      const reminders = input.reminders
        .filter((r) => r.patientId === patient.id && !r.done)
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate))
        .map((r) => ({ id: r.id, title: r.title, eventDate: r.eventDate, overdue: r.eventDate < today }))
      return {
        patient,
        hospitalDay: hospitalDay(patient.doa, today),
        labs,
        egfr,
        meds: input.meds.filter((m) => m.patientId === patient.id && m.active),
        reminders,
      }
    })
    .sort((a, b) => bedKey(a.patient.bed).localeCompare(bedKey(b.patient.bed), undefined, { numeric: true }) || a.patient.name.localeCompare(b.patient.name))
}

// patients without a bed go last
function bedKey(bed: string | null | undefined): string {
  const b = (bed ?? '').trim()
  return b ? b : '￿'
}

/** One medication as a single line: name, dose, route, frequency. */
export function medLine(m: Medication): string {
  return [m.name, m.dose, m.route, m.freq].map((s) => (s ?? '').trim()).filter(Boolean).join(' ')
}
