import { describe, expect, it } from 'vitest'
import { weeklyRedoCounts, weeklyReviewDone, autoDone, dayStatus, isFriday, lastSevenDays, minimumStreak, pickFocusChapter, FOCUS_CHAPTERS, stepsFor, targetsForWeek, weekIndexFor } from './studyPlan'

describe('studyPlan', () => {
  it('weeks and targets', () => {
    expect(weekIndexFor('2026-12-04')).toBe(0)
    expect(weekIndexFor('2026-12-10')).toBe(0)
    expect(weekIndexFor('2026-12-11')).toBe(1)
    expect(targetsForWeek(0).questions).toBe(10)
    expect(targetsForWeek(1).questions).toBe(20)
  })

  it('Friday adds the weekly review step', () => {
    expect(isFriday('2026-12-04')).toBe(true)
    expect(stepsFor('2026-12-04')).toContain('weekly')
    expect(stepsFor('2026-12-05')).not.toContain('weekly')
  })

  it('auto detection and manual override', () => {
    const t = targetsForWeek(0)
    const auto = autoDone({ caseDone: true, pages: 12, questions: 3, cardsReviewed: 0 }, t, 0)
    expect(auto).toMatchObject({ case: true, read: true, questions: false, cards: true })
    const s = dayStatus('2026-12-05', auto, { questions: true, read: false })
    expect(s.done.questions).toBe(true)
    expect(s.done.read).toBe(false)
    expect(s.doneCount).toBe(3)
    expect(s.percent).toBe(75)
  })

  it('cards step on past days needs the target', () => {
    const auto = autoDone({ caseDone: false, pages: 0, questions: 0, cardsReviewed: 5 }, targetsForWeek(0), null)
    expect(auto.cards).toBe(false)
  })

  it('focus chapter advances when its questions are all answered, but not mid-day', () => {
    const [a, b] = FOCUS_CHAPTERS
    const q = new Map([
      [a.id, ['q1', 'q2']],
      [b.id, ['q3']],
    ])
    expect(pickFocusChapter(q, [{ questionId: 'q1', day: '2026-12-03' }], '2026-12-04').id).toBe(a.id)
    const all = [
      { questionId: 'q1', day: '2026-12-03' },
      { questionId: 'q2', day: '2026-12-04' },
    ]
    expect(pickFocusChapter(q, all, '2026-12-04').id).toBe(a.id)
    expect(pickFocusChapter(q, all, '2026-12-05').id).toBe(b.id)
  })

  it('last seven days start at the plan start', () => {
    expect(lastSevenDays('2026-12-06')).toEqual(['2026-12-04', '2026-12-05', '2026-12-06'])
    expect(lastSevenDays('2026-12-20')).toHaveLength(7)
  })

  it('minimum streak counts consecutive case days', () => {
    const days = new Set(['2026-12-04', '2026-12-05', '2026-12-06'])
    expect(minimumStreak(days, '2026-12-06')).toBe(3)
    expect(minimumStreak(days, '2026-12-07')).toBe(3)
    expect(minimumStreak(days, '2026-12-08')).toBe(0)
  })
})

describe('Friday weekly review (auto)', () => {
  // 2026-12-11 is a Friday
  const A = (questionId: string, day: string, isCorrect: boolean) => ({ questionId, day, isCorrect })
  it('counts open wrong questions of the week and Friday re-practice', () => {
    const attempts = [
      A('q1', '2026-12-06', false),
      A('q2', '2026-12-08', false),
      A('q3', '2026-12-09', false),
      A('q3', '2026-12-10', true), // already fixed before Friday
      A('q4', '2026-12-01', false), // older than the week
      A('q1', '2026-12-11', true),
      A('q2', '2026-12-11', false),
    ]
    const c = weeklyRedoCounts(attempts, ['2026-12-11', '2026-12-10'])
    expect(c.get('2026-12-11')).toEqual({ weekWrong: 2, weeklyRedo: 2 })
    expect(c.has('2026-12-10')).toBe(false)
  })
  it('needs 5 redone, or all when fewer than 5', () => {
    const base = { caseDone: false, pages: 0, questions: 0, cardsReviewed: 0 }
    expect(weeklyReviewDone({ ...base, weekWrong: 2, weeklyRedo: 2 })).toBe(true)
    expect(weeklyReviewDone({ ...base, weekWrong: 12, weeklyRedo: 4 })).toBe(false)
    expect(weeklyReviewDone({ ...base, weekWrong: 12, weeklyRedo: 5 })).toBe(true)
    expect(weeklyReviewDone({ ...base, weekWrong: 0, weeklyRedo: 0 })).toBe(false)
  })
})
