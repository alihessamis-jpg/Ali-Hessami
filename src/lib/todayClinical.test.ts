import { describe, expect, it } from 'vitest'
import { buildClinicalItems, groupByPatient, latestPerTest, reminderKind, splitItems, type ClinicalInputs } from './todayClinical'
import type { ActiveReminder } from './api/reminders'

const T = '2026-12-10'
const TM = '2026-12-11'
const rem = (id: string, patientId: string, type: ActiveReminder['type'], eventDate: string, extra: Partial<ActiveReminder> = {}): ActiveReminder =>
  ({ id, patientId, patientName: `P-${patientId}`, type, title: `t-${id}`, note: null, eventDate, done: false, ...extra }) as ActiveReminder
const empty: ClinicalInputs = { reminders: [], labs: [], aki: [], anuria: [], uropathy: [] }

describe('reminderKind (same rules as the Dashboard)', () => {
  it('classifies surgery reminders', () => {
    expect(reminderKind({ type: 'surgery', eventDate: '2026-12-09' }, T, TM)).toEqual({ kind: 'surgery_passed', severity: 'critical' })
    expect(reminderKind({ type: 'surgery', eventDate: T }, T, TM)).toEqual({ kind: 'surgery_today', severity: 'critical' })
    expect(reminderKind({ type: 'surgery', eventDate: TM }, T, TM)).toEqual({ kind: 'surgery_tomorrow', severity: 'warning' })
    expect(reminderKind({ type: 'surgery', eventDate: '2026-12-20' }, T, TM)).toBeNull()
  })
  it('classifies other reminders', () => {
    expect(reminderKind({ type: 'follow_up', eventDate: '2026-12-01' }, T, TM)?.kind).toBe('overdue')
    expect(reminderKind({ type: 'follow_up', eventDate: T }, T, TM)?.kind).toBe('due_today')
    expect(reminderKind({ type: 'follow_up', eventDate: TM }, T, TM)).toBeNull()
  })
})

describe('buildClinicalItems + groupByPatient', () => {
  it('is empty when nothing is due', () => {
    expect(groupByPatient(buildClinicalItems(empty, T, T))).toEqual([])
  })

  it('groups per patient, critical patients first, critical items first', () => {
    const items = buildClinicalItems(
      {
        ...empty,
        reminders: [rem('r1', 'a', 'follow_up', T, { note: 'BMP' }), rem('r2', 'b', 'follow_up', '2026-12-20')],
        aki: [{ patientId: 'a', patientName: 'P-a', stage: 1 }],
        anuria: [{ patientId: 'c', patientName: 'P-c', rateMlKgHr: 0.123, recordedAt: `${T}T08:00:00Z` }],
        labs: [{ id: 'l1', patientId: 'a', patientName: 'P-a', date: T, test: 'K', value: 6.8, valueText: null, organism: null, unit: 'mmol/L', ref: '3.5-5.5' }],
      },
      T,
      TM,
    )
    const g = groupByPatient(items)
    expect(g.map((x) => x.patientId)).toEqual(['a', 'c']) // b's reminder is in the future
    expect(g[0].severity).toBe('critical')
    expect(g[0].items.map((i) => i.kind)).toEqual(['lab', 'aki', 'due_today'])
    expect(g[0].items[0].label).toBe('Abnormal K')
    expect(g[0].items[0].detail).toBe('6.8 mmol/L — ref 3.5-5.5')
    expect(g[0].items[2].detail).toBe('t-r1 — BMP')
    expect(g[1].items[0].detail).toBe('0.12 mL/kg/hr')
  })

  it('a warning-only patient sorts after critical ones; AKI stage 3 is critical', () => {
    const g = groupByPatient(
      buildClinicalItems(
        { ...empty, aki: [{ patientId: 'w', patientName: 'آ', stage: 2 }, { patientId: 'z', patientName: 'ی', stage: 3 }] },
        T,
        TM,
      ),
    )
    expect(g.map((x) => [x.patientId, x.severity])).toEqual([
      ['z', 'critical'],
      ['w', 'warning'],
    ])
  })
})

describe('compact card helpers', () => {
  const lab = (id: string, test: string, date: string) => ({ id, patientId: 'a', patientName: 'P-a', date, test, value: 1, valueText: null, organism: null, unit: null, ref: null })
  it('keeps only the latest abnormal result of each test per patient', () => {
    const out = latestPerTest([lab('1', 'Urine RBC', '2026-12-05'), lab('2', 'Urine RBC', '2026-12-08'), lab('3', 'UPCR', '2026-12-01')])
    expect(out.map((l) => l.id)).toEqual(['2', '3'])
  })
  it('splits alerts from labs and deduplicates labs in buildClinicalItems', () => {
    const items = buildClinicalItems(
      { ...empty, labs: [lab('1', 'Urine RBC', '2026-12-05'), lab('2', 'Urine RBC', '2026-12-08')], aki: [{ patientId: 'a', patientName: 'P-a', stage: 1 }] },
      T,
      TM,
    )
    const { alerts, labs } = splitItems(items)
    expect(alerts.map((i) => i.kind)).toEqual(['aki'])
    expect(labs.map((i) => [i.test, i.date])).toEqual([['Urine RBC', '2026-12-08']])
  })
})
