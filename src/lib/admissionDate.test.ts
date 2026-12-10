import { describe, expect, it } from 'vitest'
import { admissionIso, shamsiDoa } from './admissionDate'

describe('admissionIso', () => {
  it('converts a Shamsi DOA (as stored) to Gregorian', () => {
    expect(admissionIso('1405-09-15')).toBe('2026-12-06')
    expect(admissionIso('1405/9/1')).toBe('2026-11-22')
    expect(admissionIso('۱۴۰۵/۰۹/۱۵')).toBe('2026-12-06')
    expect(admissionIso('1405-01-01')).toBe('2026-03-21')
  })
  it('keeps a Gregorian DOA', () => {
    expect(admissionIso('2026-12-06')).toBe('2026-12-06')
    expect(admissionIso('2026-12-06T00:00:00Z')).toBe('2026-12-06')
  })
  it('rejects empty or impossible values', () => {
    expect(admissionIso(null)).toBeNull()
    expect(admissionIso('')).toBeNull()
    expect(admissionIso('next week')).toBeNull()
    expect(admissionIso('1405-13-01')).toBeNull()
    expect(admissionIso('1405-08-31')).toBeNull()
  })
})

describe('shamsiDoa', () => {
  it('formats a day the way DOA is typed', () => {
    expect(shamsiDoa(new Date(Date.UTC(2026, 11, 10, 12)))).toBe('1405-09-19')
  })
})
