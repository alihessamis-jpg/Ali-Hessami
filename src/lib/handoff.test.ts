import { describe, expect, it } from 'vitest'
import { buildHandoff, hospitalDay, latestLabs, medLine, trendOf } from './handoff'
import type { LabEntry, Medication, Patient, PatientReminder } from '../types/domain'

const lab = (patientId: string, test: string, date: string, value: number | null, unit: string | null = 'mg/dL'): LabEntry => ({
  id: `${patientId}-${test}-${date}`,
  patientId,
  test,
  date,
  value,
  unit,
})

const patient = (id: string, extra: Partial<Patient> = {}): Patient => ({ id, name: `P${id}`, careStatus: 'inpatient', ...extra })

describe('hospitalDay', () => {
  it('counts the admission day as day 1', () => {
    expect(hospitalDay('2026-12-09', '2026-12-09')).toBe(1)
    expect(hospitalDay('2026-12-01', '2026-12-09')).toBe(9)
    expect(hospitalDay('2026-02-27', '2026-03-02')).toBe(4)
  })
  it('is null without a DOA or with a future DOA', () => {
    expect(hospitalDay(null, '2026-12-09')).toBeNull()
    expect(hospitalDay('2026-12-10', '2026-12-09')).toBeNull()
  })
})

describe('trendOf', () => {
  it('compares to the previous value', () => {
    expect(trendOf(1.2, 0.8)).toBe('up')
    expect(trendOf(0.8, 1.2)).toBe('down')
    expect(trendOf(1, 1)).toBe('same')
    expect(trendOf(1, null)).toBeNull()
  })
})

describe('latestLabs', () => {
  it('takes the latest numeric value and the one before it, in sheet order', () => {
    const out = latestLabs([
      lab('a', 'Potassium', '2026-12-08', 5.9, 'mEq/L'),
      lab('a', 'Creatinine', '2026-12-09', 1.4),
      lab('a', 'Creatinine', '2026-12-07', 0.9),
      lab('a', 'Creatinine', '2026-12-08', null),
      lab('a', 'Potassium', '2026-12-09', 5.1, 'mEq/L'),
      lab('a', 'Ferritin', '2026-12-09', 300, 'ng/mL'),
    ])
    expect(out.map((l) => [l.short, l.value, l.previous, l.trend])).toEqual([
      ['Cr', 1.4, 0.9, 'up'],
      ['K', 5.1, 5.9, 'down'],
    ])
  })
  it('shows no trend across a change of unit', () => {
    const [cr] = latestLabs([lab('a', 'Creatinine', '2026-12-07', 80, 'µmol/L'), lab('a', 'Creatinine', '2026-12-09', 1.1)])
    expect(cr.previous).toBeNull()
    expect(cr.trend).toBeNull()
  })
})

describe('buildHandoff', () => {
  const reminders: PatientReminder[] = [
    { id: 'r1', patientId: 'a', type: 'custom', title: 'Repeat K', eventDate: '2026-12-10', done: false },
    { id: 'r2', patientId: 'a', type: 'custom', title: 'Echo', eventDate: '2026-12-05', done: false },
    { id: 'r3', patientId: 'a', type: 'custom', title: 'Done one', eventDate: '2026-12-01', done: true },
  ]
  const meds: Medication[] = [
    { id: 'm1', patientId: 'a', name: 'Amlodipine', dose: '2.5 mg', route: 'PO', freq: 'daily', active: true },
    { id: 'm2', patientId: 'a', name: 'Stopped drug', active: false },
  ]

  it('builds one block per patient with eGFR (Schwartz 0.413 × height / Cr), meds and open reminders', () => {
    const [a] = buildHandoff(
      {
        patients: [patient('a', { height: 100, doa: '2026-12-07', bed: '3' })],
        labs: [lab('a', 'Creatinine', '2026-12-09', 0.5)],
        meds,
        reminders,
      },
      '2026-12-09',
    )
    expect(a.hospitalDay).toBe(3)
    expect(a.egfr).toBe(83) // 0.413 × 100 / 0.5 = 82.6
    expect(a.meds.map(medLine)).toEqual(['Amlodipine 2.5 mg PO daily'])
    expect(a.reminders.map((r) => [r.title, r.overdue])).toEqual([
      ['Echo', true],
      ['Repeat K', false],
    ])
  })

  it('gives no eGFR without a height or when Cr is not in mg/dL', () => {
    const out = buildHandoff(
      {
        patients: [patient('a'), patient('b', { height: 120 })],
        labs: [lab('a', 'Creatinine', '2026-12-09', 0.5), lab('b', 'Creatinine', '2026-12-09', 60, 'µmol/L')],
        meds: [],
        reminders: [],
      },
      '2026-12-09',
    )
    expect(out.map((p) => p.egfr)).toEqual([null, null])
  })

  it('sorts by bed number, patients without a bed last', () => {
    const out = buildHandoff(
      { patients: [patient('x'), patient('b', { bed: '10' }), patient('c', { bed: '2' })], labs: [], meds: [], reminders: [] },
      '2026-12-09',
    )
    expect(out.map((p) => p.patient.id)).toEqual(['c', 'b', 'x'])
  })
})
