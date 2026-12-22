// Timing helpers for the LUS thesis bedside workflow: when dialysis ends (so
// the post-HD scan can be done within the protocol's 30-minute window), a
// calendar alarm for that moment, and when each patient's next protocol time
// point (day 1/15/30/45/60) falls due.
import { STUDY_DAYS } from './lusStudy'

export const POST_HD_WINDOW_MIN = 30
export const ALARM_LEAD_MIN = 10

/** Local Date for `YYYY-MM-DD` + `HH:MM` + duration (hours). */
export function hdEndTime(sessionDate: string, startHHMM: string, durationHours: number | null): Date | null {
  if (!sessionDate || !/^\d{1,2}:\d{2}$/.test(startHHMM) || durationHours == null || !(durationHours > 0)) return null
  const [y, mo, d] = sessionDate.split('-').map(Number)
  const [h, mi] = startHHMM.split(':').map(Number)
  if (![y, mo, d, h, mi].every(Number.isFinite) || h > 23 || mi > 59) return null
  const start = new Date(y, mo - 1, d, h, mi, 0, 0)
  return new Date(start.getTime() + Math.round(durationHours * 60) * 60_000)
}

export function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000)
}

export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function icsStamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

/**
 * One calendar event covering the post-HD scan window, with an alarm
 * ALARM_LEAD_MIN before dialysis ends and another at the end. iPhone opens a
 * downloaded .ics in Calendar, where the alarm works even if the app is closed.
 * `label` should be initials / a study code, not the patient's full name.
 */
export function buildRescanIcs(label: string, end: Date, now: Date = new Date()): string {
  const safe = label.replace(/[\r\n,;\\]/g, ' ').trim() || 'patient'
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Nephron//LUS study//FA',
    'BEGIN:VEVENT',
    `UID:lus-${end.getTime()}-${safe.replace(/\s+/g, '')}@nephron`,
    `DTSTAMP:${icsStamp(now)}`,
    `DTSTART:${icsStamp(end)}`,
    `DTEND:${icsStamp(addMinutes(end, POST_HD_WINDOW_MIN))}`,
    `SUMMARY:LUS + IVC post-HD — ${safe}`,
    `DESCRIPTION:Post-dialysis lung ultrasound and IVC within ${POST_HD_WINDOW_MIN} min of the end of HD (supine).`,
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:Post-HD LUS in 10 min',
    `TRIGGER:-PT${ALARM_LEAD_MIN}M`,
    'END:VALARM',
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'DESCRIPTION:HD ending — post-HD LUS now',
    'TRIGGER:PT0M',
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return lines.join('\r\n') + '\r\n'
}

/** Calendar date (YYYY-MM-DD) of a protocol day, day 1 = enrollment date. */
export function studyDayDate(enrollmentDate: string, day: number): string {
  const [y, m, d] = enrollmentDate.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + day - 1))
  return dt.toISOString().slice(0, 10)
}

export interface NextTimePoint {
  day: number
  date: string
  overdue: boolean
  daysLeft: number
}

/** First protocol day without a completed session; null when all five are done. */
export function nextTimePoint(enrollmentDate: string, completedDays: number[], todayIso: string): NextTimePoint | null {
  const done = new Set(completedDays)
  const day = STUDY_DAYS.find((d) => !done.has(d))
  if (day == null) return null
  const date = studyDayDate(enrollmentDate, day)
  const daysLeft = Math.round((Date.parse(date) - Date.parse(todayIso)) / 86_400_000)
  return { day, date, overdue: daysLeft < 0, daysLeft }
}
