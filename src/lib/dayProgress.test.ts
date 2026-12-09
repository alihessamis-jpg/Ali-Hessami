import { describe, expect, it } from 'vitest'
import { ringOffset, shouldCelebrate } from './dayProgress'

describe('ringOffset', () => {
  it('is empty at 0 %, full at 100 %, half way at 50 %', () => {
    expect(ringOffset(0)).toBe(302)
    expect(ringOffset(100)).toBe(0)
    expect(ringOffset(50)).toBe(151)
  })
  it('clamps out-of-range and invalid values', () => {
    expect(ringOffset(-10)).toBe(302)
    expect(ringOffset(140)).toBe(0)
    expect(ringOffset(Number.NaN)).toBe(302)
  })
})

describe('shouldCelebrate', () => {
  it('only once per day, only at 100 %', () => {
    expect(shouldCelebrate(100, '2026-12-10', null)).toBe(true)
    expect(shouldCelebrate(100, '2026-12-10', '2026-12-09')).toBe(true)
    expect(shouldCelebrate(100, '2026-12-10', '2026-12-10')).toBe(false)
    expect(shouldCelebrate(80, '2026-12-10', null)).toBe(false)
  })
})
