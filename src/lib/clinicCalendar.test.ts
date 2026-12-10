import { describe, expect, it } from 'vitest'
import { addDaysIso, agenda, buildEvents, groupByDate, isoOfJalaali, jalaaliOfIso, monthBounds, shiftMonth } from './clinicCalendar'
import type { HdSession, Patient, PatientReminder } from '../types/domain'

describe('Shamsi month helpers', () => {
  it('converts both ways', () => {
    // 1 Farvardin 1405 = 21 March 2026
    expect(isoOfJalaali(1405, 1, 1)).toBe('2026-03-21')
    expect(jalaaliOfIso('2026-12-10')).toEqual({ jy: 1405, jm: 9, jd: 19 })
  })
  it('gives the Gregorian bounds of a month', () => {
    expect(monthBounds(1405, 9)).toEqual({ from: '2026-11-22', to: '2026-12-21' })
    // Esfand of a non-leap year has 29 days
    expect(monthBounds(1404, 12)).toEqual({ from: '2026-02-20', to: '2026-03-20' })
  })
  it('steps months across the year boundary', () => {
    expect(shiftMonth(1405, 12, 1)).toEqual({ jy: 1406, jm: 1 })
    expect(shiftMonth(1405, 1, -1)).toEqual({ jy: 1404, jm: 12 })
    expect(shiftMonth(1405, 9, 0)).toEqual({ jy: 1405, jm: 9 })
  })
  it('adds days', () => {
    expect(addDaysIso('2026-12-30', 3)).toBe('2027-01-02')
  })
})

describe('buildEvents', () => {
  const patients = [
    { id: 'p1', name: 'Ali', careStatus: 'inpatient', doa: '2026-12-05' },
    { id: 'p2', name: 'Sara', careStatus: 'outpatient', doa: '2026-10-01' },
  ] as Patient[]
  const r = (id: string, eventDate: string, type: PatientReminder['type'], done = false, patientId = 'p1'): PatientReminder => ({
    id,
    patientId,
    type,
    title: id,
    eventDate,
    done,
  })
  const hd = [{ id: 'h1', patientId: 'p2', date: '2026-12-09', createdAt: '' }] as HdSession[]

  it('merges reminders, admissions in range and HD sessions, ordered by day', () => {
    const ev = buildEvents({
      reminders: [r('late', '2026-12-08', 'follow_up'), r('done', '2026-12-08', 'custom', true), r('op', '2026-12-12', 'surgery', false, 'p2')],
      patients,
      hdSessions: hd,
      today: '2026-12-10',
      range: { from: '2026-11-22', to: '2026-12-21' },
    })
    expect(ev.map((e) => `${e.date} ${e.kind}`)).toEqual([
      '2026-12-05 admission',
      '2026-12-08 follow_up',
      '2026-12-08 custom',
      '2026-12-09 hd',
      '2026-12-12 surgery',
    ])
    const late = ev.find((e) => e.title === 'late')!
    expect(late.overdue).toBe(true)
    expect(late.patientName).toBe('Ali')
    expect(ev.find((e) => e.title === 'done')!.overdue).toBe(false)
    // p2's admission (Oct) is outside the range
    expect(ev.some((e) => e.kind === 'admission' && e.patientId === 'p2')).toBe(false)
  })

  it('groups by day and builds an agenda of open reminders only', () => {
    const ev = buildEvents({
      reminders: [r('a', '2026-12-10', 'follow_up'), r('b', '2026-12-10', 'custom', true), r('c', '2026-12-15', 'surgery'), r('far', '2027-02-01', 'custom'), r('old', '2026-12-01', 'custom')],
      patients,
      hdSessions: hd,
      today: '2026-12-10',
    })
    expect(groupByDate(ev).get('2026-12-10')?.length).toBe(2)
    const ag = agenda(ev, '2026-12-10', 30)
    expect(ag.map((d) => [d.date, d.events.map((e) => e.title)])).toEqual([
      ['2026-12-10', ['a']],
      ['2026-12-15', ['c']],
    ])
  })
})
