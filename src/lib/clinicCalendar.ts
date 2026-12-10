// Clinic calendar: patient reminders (follow-up visits, surgeries, custom
// to-dos) on a Shamsi month grid, with admissions (DOA) and HD sessions as
// history markers. Pure date bookkeeping — nothing clinical is added.

import { jalaaliMonthLength, toGregorian, toJalaali } from 'jalaali-js'
import type { HdSession, Patient, PatientReminder } from '../types/domain'
import { admissionIso } from './admissionDate'

export type CalKind = 'follow_up' | 'surgery' | 'custom' | 'admission' | 'hd'

export const KIND_LABEL: Record<CalKind, string> = {
  follow_up: 'Follow-up',
  surgery: 'Surgery',
  custom: 'Reminder',
  admission: 'Admission',
  hd: 'HD session',
}

export interface CalEvent {
  key: string
  /** YYYY-MM-DD */
  date: string
  kind: CalKind
  title: string
  patientId: string
  patientName: string
  /** set for reminders, which can be ticked off or moved */
  reminderId: string | null
  done: boolean
  /** an open reminder dated before today */
  overdue: boolean
}

const pad = (n: number) => String(n).padStart(2, '0')

export function isoOfJalaali(jy: number, jm: number, jd: number): string {
  const g = toGregorian(jy, jm, jd)
  return `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`
}

export function jalaaliOfIso(iso: string): { jy: number; jm: number; jd: number } {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return toJalaali(y, m, d)
}

/** First and last Gregorian day of a Shamsi month. */
export function monthBounds(jy: number, jm: number): { from: string; to: string } {
  return { from: isoOfJalaali(jy, jm, 1), to: isoOfJalaali(jy, jm, jalaaliMonthLength(jy, jm)) }
}

export function shiftMonth(jy: number, jm: number, by: number): { jy: number; jm: number } {
  const idx = jy * 12 + (jm - 1) + by
  return { jy: Math.floor(idx / 12), jm: (idx % 12) + 1 }
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const KIND_ORDER: Record<CalKind, number> = { surgery: 0, follow_up: 1, custom: 2, admission: 3, hd: 4 }

export function buildEvents(input: {
  reminders: Array<PatientReminder & { patientName?: string }>
  patients: Patient[]
  hdSessions: HdSession[]
  today: string
  /** only admissions dated inside this range are added */
  range?: { from: string; to: string }
}): CalEvent[] {
  const names = new Map(input.patients.map((p) => [p.id, p.name]))
  const nameOf = (id: string, fallback?: string) => names.get(id) ?? fallback ?? 'Unknown'
  const out: CalEvent[] = []
  for (const r of input.reminders) {
    const date = r.eventDate.slice(0, 10)
    out.push({
      key: `r:${r.id}`,
      date,
      kind: r.type,
      title: r.title,
      patientId: r.patientId,
      patientName: nameOf(r.patientId, r.patientName),
      reminderId: r.id,
      done: r.done,
      overdue: !r.done && date < input.today,
    })
  }
  for (const p of input.patients) {
    const date = admissionIso(p.doa)
    if (!date) continue
    if (input.range && (date < input.range.from || date > input.range.to)) continue
    out.push({ key: `a:${p.id}:${date}`, date, kind: 'admission', title: 'Admitted', patientId: p.id, patientName: p.name, reminderId: null, done: false, overdue: false })
  }
  for (const s of input.hdSessions) {
    out.push({ key: `h:${s.id}`, date: s.date.slice(0, 10), kind: 'hd', title: 'HD session', patientId: s.patientId, patientName: nameOf(s.patientId), reminderId: null, done: true, overdue: false })
  }
  return out.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(a.done) - Number(b.done) ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
      a.patientName.localeCompare(b.patientName),
  )
}

export function groupByDate(events: CalEvent[]): Map<string, CalEvent[]> {
  const m = new Map<string, CalEvent[]>()
  for (const e of events) {
    const list = m.get(e.date)
    if (list) list.push(e)
    else m.set(e.date, [e])
  }
  return m
}

/** Open reminders in the next `days` days (today included), grouped by day, in order. */
export function agenda(events: CalEvent[], today: string, days: number): Array<{ date: string; events: CalEvent[] }> {
  const end = addDaysIso(today, days - 1)
  const upcoming = events.filter((e) => e.reminderId && !e.done && e.date >= today && e.date <= end)
  return [...groupByDate(upcoming)].map(([date, evs]) => ({ date, events: evs }))
}
