import { describe, expect, it } from 'vitest'
import { entryMatchesTally, newSinceBaseline, tallyTotal, type ProcedureTally } from './procedureTally'

const biopsy: ProcedureTally = {
  id: '1',
  procedure: 'Kidney biopsy',
  labelFa: 'بیوپسی کلیه',
  matchTerms: ['biopsy', 'بیوپسی'],
  baselineCount: 77,
  asOf: '2026-12-29',
  sort: 0,
}
const capd: ProcedureTally = { ...biopsy, id: '2', procedure: 'CAPD catheter', matchTerms: ['CAPD', 'PD catheter', 'Tenckhoff'], baselineCount: 41 }

describe('procedure tally', () => {
  it('matches procedure text case-insensitively', () => {
    expect(entryMatchesTally({ date: '2027-01-02', procedure: 'Kidney Biopsy' }, biopsy)).toBe(true)
    expect(entryMatchesTally({ date: '2027-01-02', procedure: 'tenckhoff catheter insertion' }, capd)).toBe(true)
    expect(entryMatchesTally({ date: '2027-01-02', procedure: 'HD catheter' }, capd)).toBe(false)
    expect(entryMatchesTally({ date: '2027-01-02', procedure: null }, biopsy)).toBe(false)
  })

  it('adds only entries logged after the baseline date', () => {
    const entries = [
      { date: '2026-12-20', procedure: 'Kidney Biopsy' }, // already inside the 77
      { date: '2026-12-29', procedure: 'Kidney Biopsy' }, // same day as baseline → inside
      { date: '2027-01-03', procedure: 'Kidney biopsy' },
      { date: '2027-01-05', procedure: 'CAPD catheter' },
    ]
    expect(newSinceBaseline(entries, biopsy)).toBe(1)
    expect(tallyTotal(entries, biopsy)).toBe(78)
    expect(tallyTotal(entries, capd)).toBe(42)
  })
})
