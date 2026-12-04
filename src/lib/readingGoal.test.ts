import { describe, expect, it } from 'vitest'
import { estimatedPage, stopSectionIndex } from './readingGoal'

describe('readingGoal', () => {
  it('stops after enough sections to cover the pages left', () => {
    // 18 pages over 17 sections ≈ 1.06 p/section → 10 pages ≈ 10 sections
    expect(stopSectionIndex(17, 18, -1, 10)).toBe(9)
    expect(stopSectionIndex(17, 18, 4, 10)).toBe(14)
    expect(stopSectionIndex(17, 18, 12, 10)).toBe(16)
  })
  it('goal already met: stop where you are', () => {
    expect(stopSectionIndex(17, 18, 5, 0)).toBe(5)
  })
  it('estimates the book page', () => {
    expect(estimatedPage(1883, 18, 17, 0)).toBe(1883)
    expect(estimatedPage(1883, 18, 17, 16)).toBe(1899)
  })
})
