import { describe, expect, it } from 'vitest'
import { isOpenGap, pickWarmup, warmupDoneCount, weakAreas, type MentorAttempt, type MentorQuestion } from './mentor'

const q = (id: string, groupKey: string): MentorQuestion => ({ id, groupKey, groupLabel: groupKey.toUpperCase() })
const questions = new Map(
  [q('a1', 'mbd'), q('a2', 'mbd'), q('a3', 'mbd'), q('b1', 'pd'), q('b2', 'pd'), q('c1', 'aki'), q('c2', 'aki')].map((x) => [x.id, x])
)
const att = (questionId: string, day: string, isCorrect: boolean, hh = '10'): MentorAttempt => ({
  questionId,
  day,
  at: `${day}T${hh}:00:00Z`,
  isCorrect,
})

describe('weakAreas', () => {
  it('uses the last answer per question and keeps groups below 70% with ≥2 questions', () => {
    const attempts = [
      att('a1', '2026-12-01', false),
      att('a2', '2026-12-01', false),
      att('a3', '2026-12-01', true),
      att('b1', '2026-12-01', false),
      att('b1', '2026-12-02', true), // fixed later
      att('b2', '2026-12-02', true),
      att('c1', '2026-12-02', false), // only one aki question: not enough
    ]
    const w = weakAreas(attempts, questions)
    expect(w.map((x) => x.key)).toEqual(['mbd'])
    expect(w[0]).toMatchObject({ attempted: 3, correct: 1, percent: 33 })
  })

  it('ignores attempts on unknown questions', () => {
    expect(weakAreas([att('zz', '2026-12-01', false), att('yy', '2026-12-01', false)], questions)).toEqual([])
  })
})

describe('pickWarmup', () => {
  const attempts = [
    att('a1', '2026-12-01', false),
    att('a2', '2026-12-01', false),
    att('a3', '2026-12-01', false),
    att('b1', '2026-12-01', false),
    att('b2', '2026-12-01', true),
    att('c1', '2026-12-01', true),
  ]

  it('picks open mistakes from the weakest area first', () => {
    const w = pickWarmup(attempts, questions, '2026-12-14')
    expect(w).toHaveLength(3)
    expect(new Set(w)).toEqual(new Set(['a1', 'a2', 'a3']))
  })

  it('stays the same through the day even after answering', () => {
    const before = pickWarmup(attempts, questions, '2026-12-14')
    const after = pickWarmup([...attempts, att(before[0], '2026-12-14', true)], questions, '2026-12-14')
    expect(after).toEqual(before)
  })

  it('drops mistakes that were answered right on an earlier day', () => {
    const w = pickWarmup([...attempts, att('b1', '2026-12-10', true)], questions, '2026-12-14', 10)
    expect(w).not.toContain('b1')
  })

  it('returns nothing when there are no open mistakes', () => {
    expect(pickWarmup([att('a1', '2026-12-01', true)], questions, '2026-12-14')).toEqual([])
  })

  it('counts warm-up questions answered today', () => {
    const w = ['a1', 'a2', 'a3']
    const today = [att('a1', '2026-12-14', true), att('a1', '2026-12-14', false, '11'), att('a2', '2026-12-14', false)]
    expect(warmupDoneCount([...attempts, ...today], w, '2026-12-14')).toBe(2)
  })
})

describe('isOpenGap', () => {
  it('treats resolved/done/closed as closed, anything else as open', () => {
    expect(isOpenGap('open')).toBe(true)
    expect(isOpenGap(null)).toBe(true)
    expect(isOpenGap('Resolved')).toBe(false)
    expect(isOpenGap('done')).toBe(false)
  })
})
