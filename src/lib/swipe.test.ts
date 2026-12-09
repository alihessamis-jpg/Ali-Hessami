import { describe, expect, it } from 'vitest'
import { swipeDirection } from './swipe'

describe('swipeDirection', () => {
  it('commits a long drag either way', () => {
    expect(swipeDirection(140, 0)).toBe(1)
    expect(swipeDirection(-140, 0)).toBe(-1)
  })
  it('commits a short fast flick, but not a tiny jitter', () => {
    expect(swipeDirection(50, 900)).toBe(1)
    expect(swipeDirection(-50, -900)).toBe(-1)
    expect(swipeDirection(10, 900)).toBe(0)
  })
  it('springs back from a slow short drag or a flick against the drag', () => {
    expect(swipeDirection(80, 100)).toBe(0)
    expect(swipeDirection(60, -900)).toBe(0)
  })
})
