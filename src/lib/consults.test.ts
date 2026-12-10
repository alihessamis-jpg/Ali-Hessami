import { describe, expect, it } from 'vitest'
import { consultCaseText, consultIdentifiers, consultStage, stripIdentifiers } from './consults'
import type { AttendingConsult } from '../types/domain'

const base: AttendingConsult = {
  id: 'c1',
  consultDate: '2026-12-10',
  patientName: 'آرین محمدی',
  fileNo: '458812',
  patientAge: '6 y',
  patientSex: 'M',
  ward: 'PICU',
  consultQuestion: 'Rising Cr after cardiac surgery',
  historySummary: 'آرین محمدی، پرونده 458812، 2 days post-op',
  labsSummary: 'Cr 0.4 → 1.1 mg/dL',
  yourAssessment: 'Prerenal AKI vs ATN',
  yourPlan: 'FeNa, urine sediment',
  attendingName: 'دکتر رضایی',
  attendingApproach: 'ATN, nephrotoxins — discussed with دکتر رضایی',
  attendingPlan: 'Stop vancomycin level-guided, renal US',
}

describe('consultStage', () => {
  it('draft → awaiting attending → complete', () => {
    expect(consultStage({ ...base, yourAssessment: null, yourPlan: null, attendingApproach: null, attendingPlan: null })).toBe('draft')
    expect(consultStage({ ...base, attendingApproach: '  ', attendingPlan: null })).toBe('awaiting_attending')
    expect(consultStage(base)).toBe('complete')
  })
})

describe('de-identification', () => {
  it('identifiers are the name and file number only', () => {
    expect(consultIdentifiers(base)).toEqual(['آرین محمدی', '458812'])
    expect(consultIdentifiers({ ...base, patientName: ' ', fileNo: null })).toEqual([])
  })

  it('the case text never contains the name, file number or attending name', () => {
    const text = consultCaseText(base)
    for (const id of ['آرین', 'محمدی', '458812', 'رضایی']) expect(text).not.toContain(id)
    expect(text).toContain('Age: 6 y · Sex: M · Consulting ward: PICU')
    expect(text).toContain('MY ASSESSMENT')
    expect(text).toContain("ATTENDING'S PLAN:\nStop vancomycin level-guided, renal US")
    expect(text).toContain('Cr 0.4 → 1.1 mg/dL')
  })

  it('empty sections are left out', () => {
    const text = consultCaseText({ id: 'c', consultDate: '2026-12-10', yourAssessment: 'x' })
    expect(text).toBe('MY ASSESSMENT (the physician asking you):\nx')
  })

  it('does not strip parts of other words', () => {
    const c = { ...base, patientName: 'Ali Rad' }
    expect(stripIdentifiers('Ali has radial pulse; Rad', c)).toBe('[حذف‌شده] has radial pulse; [حذف‌شده]')
  })
})
