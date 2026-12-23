import { describe, expect, it } from 'vitest'
import { regimenChanged } from './lusStudyEnrollment'

const amlo = { drug: 'Amlodipine', dose: '5', unit: 'mg', frequency: 'Daily' }
const enal = { drug: 'Enalapril', dose: '2.5', unit: 'mg', frequency: 'BID' }

describe('regimenChanged', () => {
  it('ignores order, case and empty rows', () => {
    expect(regimenChanged([amlo, enal], [{ ...enal, drug: 'enalapril' }, amlo, { drug: '', dose: '', unit: 'mg', frequency: '' }])).toBe(false)
  })
  it('detects a dose change, an added drug and a stopped drug', () => {
    expect(regimenChanged([amlo], [{ ...amlo, dose: '7.5' }])).toBe(true)
    expect(regimenChanged([amlo], [amlo, enal])).toBe(true)
    expect(regimenChanged([amlo, enal], [amlo])).toBe(true)
  })
})
