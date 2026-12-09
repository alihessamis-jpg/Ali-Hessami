import { describe, expect, it } from 'vitest'
import { blockProgress, blocksDone, formatFocusTime } from './focusTimer'

describe('formatFocusTime', () => {
  it('formats in Persian digits', () => {
    expect(formatFocusTime(0)).toBe('۰۰:۰۰')
    expect(formatFocusTime(65)).toBe('۰۱:۰۵')
    expect(formatFocusTime(3725)).toBe('۱:۰۲:۰۵')
    expect(formatFocusTime(-5)).toBe('۰۰:۰۰')
  })
})

describe('focus blocks', () => {
  it('tracks progress through 25-minute blocks', () => {
    expect(blockProgress(0)).toBe(0)
    expect(blockProgress(750)).toBeCloseTo(0.5)
    expect(blockProgress(1500)).toBe(0)
    expect(blocksDone(1499)).toBe(0)
    expect(blocksDone(1500)).toBe(1)
    expect(blocksDone(3100)).toBe(2)
  })
})
