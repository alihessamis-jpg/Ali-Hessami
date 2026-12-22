import { describe, expect, it } from 'vitest'
import { buildRescanIcs, hdEndTime, hhmm, nextTimePoint, studyDayDate } from './lusSchedule'

describe('hdEndTime', () => {
  it('adds the dialysis duration to the start time', () => {
    const end = hdEndTime('2026-12-22', '07:30', 4)!
    expect(hhmm(end)).toBe('11:30')
    expect(hhmm(hdEndTime('2026-12-22', '08:15', 3.5)!)).toBe('11:45')
  })
  it('rejects bad input', () => {
    expect(hdEndTime('2026-12-22', '7.30', 4)).toBeNull()
    expect(hdEndTime('2026-12-22', '07:30', null)).toBeNull()
    expect(hdEndTime('2026-12-22', '25:00', 4)).toBeNull()
  })
})

describe('buildRescanIcs', () => {
  it('has the window and two alarms, no line breaks in the label', () => {
    const end = new Date(Date.UTC(2026, 11, 22, 8, 0))
    const ics = buildRescanIcs('A.H.\nx', end, new Date(Date.UTC(2026, 11, 22, 4, 0)))
    expect(ics).toContain('DTSTART:20261222T080000Z')
    expect(ics).toContain('DTEND:20261222T083000Z')
    expect(ics).toContain('TRIGGER:-PT10M')
    expect(ics).toContain('TRIGGER:PT0M')
    expect(ics).toContain('SUMMARY:LUS + IVC post-HD — A.H. x')
  })
})

describe('protocol schedule', () => {
  it('day 1 is the enrollment date', () => {
    expect(studyDayDate('2026-12-22', 1)).toBe('2026-12-22')
    expect(studyDayDate('2026-12-22', 15)).toBe('2027-01-05')
    expect(studyDayDate('2026-12-22', 60)).toBe('2027-02-19')
  })
  it('finds the next missing time point and flags overdue', () => {
    expect(nextTimePoint('2026-12-01', [1], '2026-12-10')).toEqual({ day: 15, date: '2026-12-15', overdue: false, daysLeft: 5 })
    expect(nextTimePoint('2026-12-01', [1], '2026-12-20')?.overdue).toBe(true)
    expect(nextTimePoint('2026-12-01', [1, 15, 30, 45, 60], '2027-03-01')).toBeNull()
  })
})
