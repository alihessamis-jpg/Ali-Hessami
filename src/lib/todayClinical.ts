// «امروز» — the clinical half of the Today page: which active patients need
// something today, grouped per patient, most urgent first. Pure: the page
// loads the rows (same sources as the Dashboard alerts) and passes them in.
// Thresholds are applied where the rows are built (lib/api/dashboard.ts);
// this only orders and labels them.

import type { AbnormalLab, AkiAlert, AnuriaAlert, UropathyWatch } from './api/dashboard'
import type { ActiveReminder } from './api/reminders'

export type ClinicalSeverity = 'critical' | 'warning'
export type ClinicalKind =
  | 'anuria'
  | 'lab'
  | 'aki'
  | 'surgery_passed'
  | 'surgery_today'
  | 'overdue'
  | 'surgery_tomorrow'
  | 'due_today'
  | 'uropathy'

export interface ClinicalItem {
  id: string
  kind: ClinicalKind
  severity: ClinicalSeverity
  patientId: string
  patientName: string
  /** short label: medical terms in English, the rest (reminders) in Persian */
  label: string
  /** optional detail: the reminder text, the lab result, … */
  detail: string | null
  /** lab items: the test name and result date */
  test?: string
  date?: string
}

export interface PatientToday {
  patientId: string
  patientName: string
  severity: ClinicalSeverity
  items: ClinicalItem[]
}

export interface ClinicalInputs {
  reminders: ActiveReminder[]
  labs: AbnormalLab[]
  aki: AkiAlert[]
  anuria: AnuriaAlert[]
  uropathy: UropathyWatch[]
}

const KIND_ORDER: ClinicalKind[] = ['anuria', 'lab', 'aki', 'surgery_passed', 'surgery_today', 'overdue', 'surgery_tomorrow', 'due_today', 'uropathy']

/** Same rules as the Dashboard: what a not-done reminder means today (null = nothing today). */
export function reminderKind(r: Pick<ActiveReminder, 'type' | 'eventDate'>, today: string, tomorrow: string): { kind: ClinicalKind; severity: ClinicalSeverity } | null {
  if (r.type === 'surgery') {
    if (r.eventDate < today) return { kind: 'surgery_passed', severity: 'critical' }
    if (r.eventDate === today) return { kind: 'surgery_today', severity: 'critical' }
    if (r.eventDate === tomorrow) return { kind: 'surgery_tomorrow', severity: 'warning' }
    return null
  }
  if (r.eventDate < today) return { kind: 'overdue', severity: 'critical' }
  if (r.eventDate === today) return { kind: 'due_today', severity: 'warning' }
  return null
}

const REMINDER_LABEL: Partial<Record<ClinicalKind, string>> = {
  surgery_passed: 'Surgery date passed',
  surgery_today: 'Surgery today',
  surgery_tomorrow: 'Surgery tomorrow',
  overdue: 'یادآور عقب‌افتاده',
  due_today: 'یادآور امروز',
}

function joinText(...parts: (string | null | undefined)[]): string | null {
  const s = parts.map((p) => (p ?? '').trim()).filter(Boolean).join(' — ')
  return s || null
}

export function buildClinicalItems(src: ClinicalInputs, today: string, tomorrow: string): ClinicalItem[] {
  const items: ClinicalItem[] = []
  for (const a of src.anuria)
    items.push({ id: `anuria-${a.patientId}`, kind: 'anuria', severity: 'critical', patientId: a.patientId, patientName: a.patientName, label: 'Anuria', detail: `${a.rateMlKgHr.toFixed(2)} mL/kg/hr` })
  for (const l of latestPerTest(src.labs)) {
    const result = l.organism ?? l.valueText ?? joinText(l.value != null ? `${l.value}${l.unit ? ` ${l.unit}` : ''}` : null, l.ref ? `ref ${l.ref}` : null)
    items.push({ id: `lab-${l.id}`, kind: 'lab', severity: 'critical', patientId: l.patientId, patientName: l.patientName, label: `Abnormal ${l.test}`, detail: result, test: l.test, date: l.date })
  }
  for (const a of src.aki)
    items.push({ id: `aki-${a.patientId}`, kind: 'aki', severity: a.stage === 3 ? 'critical' : 'warning', patientId: a.patientId, patientName: a.patientName, label: `AKI stage ${a.stage}`, detail: null })
  for (const r of src.reminders) {
    const k = reminderKind(r, today, tomorrow)
    if (!k) continue
    items.push({ id: `rem-${r.id}`, kind: k.kind, severity: k.severity, patientId: r.patientId, patientName: r.patientName, label: REMINDER_LABEL[k.kind]!, detail: joinText(r.title, r.note) })
  }
  for (const w of src.uropathy)
    items.push({ id: `uro-${w.patientId}-${w.surgeryDate}`, kind: 'uropathy', severity: 'warning', patientId: w.patientId, patientName: w.patientName, label: 'Post-obstructive diuresis watch', detail: null })
  return items.sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind))
}

/** One abnormal result per patient and test: the most recent one. */
export function latestPerTest<T extends { patientId: string; test: string; date: string }>(labs: T[]): T[] {
  const best = new Map<string, T>()
  for (const l of labs) {
    const key = `${l.patientId}\u0000${l.test}`
    const cur = best.get(key)
    if (!cur || l.date > cur.date) best.set(key, l)
  }
  return labs.filter((l) => best.get(`${l.patientId}\u0000${l.test}`) === l)
}

/** A patient's items split for the compact card: alerts (reminders, AKI, …) and abnormal labs. */
export function splitItems(items: ClinicalItem[]): { alerts: ClinicalItem[]; labs: ClinicalItem[] } {
  return { alerts: items.filter((i) => i.kind !== 'lab'), labs: items.filter((i) => i.kind === 'lab') }
}

const sevRank = (s: ClinicalSeverity) => (s === 'critical' ? 0 : 1)

/** One row per patient: critical patients first, then by name. */
export function groupByPatient(items: ClinicalItem[]): PatientToday[] {
  const by = new Map<string, PatientToday>()
  for (const it of items) {
    const g = by.get(it.patientId) ?? { patientId: it.patientId, patientName: it.patientName, severity: it.severity, items: [] }
    g.items.push(it)
    if (it.severity === 'critical') g.severity = 'critical'
    by.set(it.patientId, g)
  }
  return [...by.values()].sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || a.patientName.localeCompare(b.patientName, 'fa'))
}
