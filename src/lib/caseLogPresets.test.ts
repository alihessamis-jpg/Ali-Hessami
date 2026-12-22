import { describe, expect, it } from 'vitest'
import { guessCaseLogCategory } from './caseLogPresets'

describe('guessCaseLogCategory', () => {
  it('maps common diagnoses', () => {
    expect(guessCaseLogCategory('IgA nephropathy with crescentic RPGN')).toBe('Glomerular disease')
    expect(guessCaseLogCategory('AKI on sepsis')).toBe('AKI')
    expect(guessCaseLogCategory('ESRD on HD')).toBe('Hemodialysis')
    expect(guessCaseLogCategory('Febrile UTI, grade IV VUR')).toBe('CAKUT / urologic')
    expect(guessCaseLogCategory('Distal RTA')).toBe('Tubulopathy')
  })
  it('falls back to the first category', () => {
    expect(guessCaseLogCategory('')).toBe('Glomerular disease')
    expect(guessCaseLogCategory(null)).toBe('Glomerular disease')
  })
})
