import { describe, expect, it } from 'vitest'
import { addDays, buildWeeklyReport, weekStart, type WeeklyInputs } from './weeklyReport'
import type { LibraryCard } from '../types/domain'

const card = (id: string, history: Array<[string, 'again' | 'hard' | 'good' | 'easy']>, extra: Partial<LibraryCard> = {}): LibraryCard =>
  ({
    id,
    chapterId: 'ch1',
    kind: 'basic',
    front: 'f',
    back: 'b',
    status: 'approved',
    tags: [],
    due: '2026-12-30',
    stability: null,
    difficulty: null,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: history.length,
    lapses: 0,
    state: 2,
    lastReview: null,
    reviewHistory: history.map(([date, rating]) => ({ date, rating })),
    ...extra,
  }) as LibraryCard

const empty: WeeklyInputs = { readingLog: [], cards: [], mistakes: [], attempts: [], questions: [] }

describe('week boundaries', () => {
  it('weeks start on Saturday', () => {
    expect(weekStart('2026-12-12')).toBe('2026-12-12') // Saturday
    expect(weekStart('2026-12-18')).toBe('2026-12-12') // Friday
    expect(weekStart('2026-12-13')).toBe('2026-12-12') // Sunday
    expect(weekStart('2026-12-11')).toBe('2026-12-05') // Friday before
  })
  it('adds days across months', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
})

describe('buildWeeklyReport', () => {
  it('counts pages, reviews, recall and new cards for this week and the week before', () => {
    const r = buildWeeklyReport(
      {
        ...empty,
        readingLog: [
          { logDate: '2026-12-12', pagesRead: 10 },
          { logDate: '2026-12-14', pagesRead: 5 },
          { logDate: '2026-12-08', pagesRead: 7 }, // previous week
        ],
        cards: [
          card('a', [['2026-12-12', 'good'], ['2026-12-14', 'again']]), // new this week
          card('b', [['2026-12-01', 'good'], ['2026-12-13', 'easy'], ['2026-12-15', 'hard']]),
        ],
      },
      '2026-12-15',
    )
    expect([r.start, r.end]).toEqual(['2026-12-12', '2026-12-18'])
    expect(r.days.map((d) => [d.day, d.pages, d.reviews]).slice(0, 4)).toEqual([
      ['2026-12-12', 10, 1],
      ['2026-12-13', 0, 1],
      ['2026-12-14', 5, 1],
      ['2026-12-15', 0, 1],
    ])
    expect(r.totals).toMatchObject({ pages: 15, reviews: 4, recall: 50, newCards: 1, activeDays: 4 })
    expect(r.previous).toMatchObject({ pages: 7, reviews: 0, recall: null })
  })

  it('finds where this week’s mistakes were and the weakest question topics', () => {
    const r = buildWeeklyReport(
      {
        ...empty,
        mistakes: [
          { id: '1', cardId: 'a', chapterId: 'ch2', reason: 'knowledge_gap', createdAt: '2026-12-13' },
          { id: '2', cardId: 'b', chapterId: 'ch2', reason: 'misread', createdAt: '2026-12-14' },
          { id: '3', cardId: 'c', chapterId: 'ch5', reason: 'knowledge_gap', createdAt: '2026-12-16' },
          { id: '4', cardId: 'd', chapterId: 'ch9', reason: 'guessed', createdAt: '2026-12-01' }, // older
        ],
        questions: [
          { id: 'q1', topic: 'Nephrotic syndrome' },
          { id: 'q2', topic: 'RTA' },
          { id: 'q3', topic: 'CKD-MBD' },
        ],
        attempts: [
          { id: 'x1', questionId: 'q1', selectedIndex: 0, isCorrect: true, attemptedAt: '2026-12-13' },
          { id: 'x2', questionId: 'q1', selectedIndex: 1, isCorrect: false, attemptedAt: '2026-12-13' },
          { id: 'x3', questionId: 'q2', selectedIndex: 0, isCorrect: false, attemptedAt: '2026-12-14' },
          { id: 'x4', questionId: 'q2', selectedIndex: 0, isCorrect: false, attemptedAt: '2026-12-14' },
          { id: 'x5', questionId: 'q3', selectedIndex: 0, isCorrect: false, attemptedAt: '2026-12-14' }, // only 1 attempt
        ],
      },
      '2026-12-16',
    )
    expect(r.totals.mistakes).toBe(3)
    expect(r.mistakesByReason).toEqual([
      { reason: 'knowledge_gap', count: 2 },
      { reason: 'misread', count: 1 },
    ])
    expect(r.weakChapters).toEqual([
      { chapterId: 'ch2', count: 2 },
      { chapterId: 'ch5', count: 1 },
    ])
    expect(r.weakTopics).toEqual([
      { topic: 'RTA', correct: 0, total: 2 },
      { topic: 'Nephrotic syndrome', correct: 1, total: 2 },
    ])
    expect(r.totals).toMatchObject({ questions: 5, questionAccuracy: 20 })
  })

  it('counts approved, already-seen cards due in the 7 days after the week', () => {
    const r = buildWeeklyReport(
      {
        ...empty,
        cards: [
          card('a', [['2026-12-10', 'good']], { due: '2026-12-19' }),
          card('b', [['2026-12-10', 'good']], { due: '2026-12-25' }),
          card('c', [['2026-12-10', 'good']], { due: '2026-12-26' }), // after next week
          card('d', [], { due: '2026-12-20' }), // never reviewed
          card('e', [['2026-12-10', 'good']], { due: '2026-12-20', status: 'suggested' }),
        ],
      },
      '2026-12-15',
    )
    expect(r.dueNextWeek).toBe(2)
  })
})
