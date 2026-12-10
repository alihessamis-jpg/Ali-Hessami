import { describe, expect, it } from 'vitest'
import { admissionLabs, buildDischargeSummary, labLine, lengthOfStay, noteCourseLine } from './dischargeSummary'
import type { LabEntry, Patient } from '../types/domain'

const lab = (test: string, value: number, date: string, unit: string | null = 'mg/dL', patientId = 'p1'): LabEntry => ({
  id: `${test}-${date}-${value}`,
  patientId,
  date,
  test,
  value,
  unit,
})

const patient: Patient = {
  id: 'p1',
  name: 'Test',
  careStatus: 'inpatient',
  doa: '2026-12-01',
  height: 110,
  diagnosis: 'AKI',
}

describe('lengthOfStay', () => {
  it('counts both the admission and discharge days', () => {
    expect(lengthOfStay('2026-12-01', '2026-12-01')).toBe(1)
    expect(lengthOfStay('2026-12-01', '2026-12-10')).toBe(10)
  })
  it('is null without an admission date or when discharge is before it', () => {
    expect(lengthOfStay(null, '2026-12-10')).toBeNull()
    expect(lengthOfStay('2026-12-10', '2026-12-01')).toBeNull()
  })
})

describe('admissionLabs', () => {
  it('first, peak and last creatinine of this admission only', () => {
    const labs = admissionLabs(
      [
        lab('Creatinine', 0.4, '2026-11-01'), // earlier admission: ignored
        lab('Creatinine', 1.2, '2026-12-01'),
        lab('Creatinine', 2.4, '2026-12-03'),
        lab('Creatinine', 0.6, '2026-12-09'),
        lab('Creatinine', 0.5, '2026-12-12'), // after discharge: ignored
      ],
      '2026-12-01',
      '2026-12-10',
    )
    expect(labs).toHaveLength(1)
    expect(labs[0]).toMatchObject({ short: 'Cr', first: { value: 1.2 }, last: { value: 0.6 }, peak: { value: 2.4, date: '2026-12-03' }, count: 3 })
  })

  it('no peak when the highest is the first or last value', () => {
    const [cr] = admissionLabs([lab('Creatinine', 2, '2026-12-01'), lab('Creatinine', 1, '2026-12-05')], '2026-12-01', '2026-12-10')
    expect(cr.peak).toBeNull()
  })

  it('keeps to the latest unit, so a unit change is not compared', () => {
    const [cr] = admissionLabs(
      [lab('Creatinine', 1.2, '2026-12-01'), lab('Creatinine', 70, '2026-12-05', 'µmol/L'), lab('Creatinine', 60, '2026-12-08', 'µmol/L')],
      '2026-12-01',
      '2026-12-10',
    )
    expect(cr).toMatchObject({ unit: 'µmol/L', first: { value: 70 }, last: { value: 60 }, count: 2 })
  })

  it('only the fixed handoff labs, in their order, skipping text results', () => {
    const labs = admissionLabs(
      [lab('Potassium', 5.9, '2026-12-02', 'mEq/L'), lab('Creatinine', 1, '2026-12-02'), lab('Ferritin', 300, '2026-12-02', 'ng/mL'), { ...lab('Sodium', 0, '2026-12-02'), value: null, valueText: 'hemolysed' }],
      '2026-12-01',
      '2026-12-10',
    )
    expect(labs.map((l) => l.short)).toEqual(['Cr', 'K'])
  })
})

describe('buildDischargeSummary', () => {
  const input = {
    patient,
    labs: [lab('Creatinine', 1.0, '2026-12-01'), lab('Creatinine', 0.5, '2026-12-09'), lab('Creatinine', 3, '2026-12-05', 'mg/dL', 'p2')],
    meds: [
      { id: 'm1', patientId: 'p1', name: 'Prednisolone', dose: '20 mg', route: 'PO', freq: 'daily', active: true },
      { id: 'm2', patientId: 'p1', name: 'Ceftriaxone', dose: '1 g', route: 'IV', freq: 'q24h', active: false },
      { id: 'm3', patientId: 'p1', name: 'Enalapril', dose: '2.5 mg', route: 'PO', freq: 'BID', active: true },
    ],
    reminders: [
      { id: 'r1', patientId: 'p1', type: 'follow_up' as const, title: 'Clinic visit', eventDate: '2026-12-20', done: false },
      { id: 'r2', patientId: 'p1', type: 'custom' as const, title: 'Old', eventDate: '2026-12-02', done: true },
    ],
    followUps: [
      { id: 'f1', patientId: 'p1', category: 'pathology' as const, description: 'Kidney biopsy report', orderedDate: '2026-12-06', resolved: false, createdAt: '' },
      { id: 'f2', patientId: 'p1', category: 'culture' as const, description: 'Urine culture', orderedDate: '2026-12-02', resolved: true, createdAt: '' },
    ],
    notes: [
      { id: 'n0', patientId: 'p1', date: '2026-11-10', A: 'previous admission' },
      { id: 'n2', patientId: 'p1', date: '2026-12-05', A: 'improving', P: 'taper' },
      { id: 'n1', patientId: 'p1', date: '2026-12-02', A: 'AKI' },
    ],
  }

  it('assembles the admission from the chart', () => {
    const s = buildDischargeSummary(input, '2026-12-10')
    expect(s.admissionDate).toBe('2026-12-01')
    expect(s.lengthOfStay).toBe(10)
    expect(s.labs.map((l) => [l.first.value, l.last.value])).toEqual([[1, 0.5]])
    expect(s.meds).toEqual(['Enalapril 2.5 mg PO BID', 'Prednisolone 20 mg PO daily'])
    expect(s.followUp).toEqual(['2026-12-20 — Clinic visit', 'Pending: Kidney biopsy report (ordered 2026-12-06)'])
    expect(s.notes.map((n) => n.id)).toEqual(['n1', 'n2'])
  })

  it('Schwartz eGFR at admission and discharge from the recorded height (0.413 × 110 / Cr)', () => {
    const s = buildDischargeSummary(input, '2026-12-10')
    expect(s.egfr).toEqual({ first: 45, last: 91, heightCm: 110 })
  })

  it('no eGFR without a height or when Cr is not in mg/dL', () => {
    expect(buildDischargeSummary({ ...input, patient: { ...patient, height: null } }, '2026-12-10').egfr).toBeNull()
    const umol = { ...input, labs: [lab('Creatinine', 88, '2026-12-01', 'µmol/L')] }
    expect(buildDischargeSummary(umol, '2026-12-10').egfr).toBeNull()
  })

  it('without an admission date all labs up to discharge are used and the stay is unknown', () => {
    const s = buildDischargeSummary({ ...input, patient: { ...patient, doa: null } }, '2026-12-10')
    expect(s.lengthOfStay).toBeNull()
    expect(s.notes.map((n) => n.id)).toEqual(['n0', 'n1', 'n2'])
  })
})

describe('lines', () => {
  it('lab line with a peak, and a single value with its date', () => {
    const [cr, k] = admissionLabs(
      [lab('Creatinine', 1.2, '2026-12-01'), lab('Creatinine', 2.4, '2026-12-03'), lab('Creatinine', 0.6, '2026-12-09'), lab('Potassium', 5.1, '2026-12-02', 'mEq/L')],
      '2026-12-01',
      '2026-12-10',
    )
    expect(labLine(cr)).toBe('Cr 1.2 → 0.6 mg/dL (peak 2.4 on 2026-12-03)')
    expect(labLine(k)).toBe('K 5.1 mEq/L (2026-12-02)')
  })

  it('note line joins assessment and plan; empty notes give nothing', () => {
    expect(noteCourseLine({ id: 'n', patientId: 'p1', date: '2026-12-05', A: 'improving', P: 'taper\nsteroids' })).toBe('2026-12-05: improving — taper steroids')
    expect(noteCourseLine({ id: 'n', patientId: 'p1', date: '2026-12-05', S: 'only subjective' })).toBeNull()
  })
})
