// Weekly study report (Saturday → Friday, the Iranian week): what was read
// and reviewed this week compared with the week before, where the mistakes
// were, and what is coming up next week. Pure: built from data the app
// already stores (reading log, card review history, mistakes, board question
// attempts). No AI.

import type { BoardQuestion, BoardQuestionAttempt, FsrsRating, LibraryCard, LibraryCardMistake, MistakeReason, ReadingLogEntry } from '../types/domain'

const DAY = 86_400_000

function pad(n: number) {
  return String(n).padStart(2, '0')
}

/** Local calendar day (YYYY-MM-DD) of a timestamp or date string. */
export function localDay(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Calendar arithmetic on YYYY-MM-DD strings (UTC-safe). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d) + n * DAY)
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** The Saturday that starts the week containing `day`. */
export function weekStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 Sun … 6 Sat
  return addDays(day, -((dow + 1) % 7))
}

export interface WeekTotals {
  pages: number
  reviews: number
  /** (good + easy) / all reviews, 0–100; null without reviews */
  recall: number | null
  /** cards reviewed for the first time */
  newCards: number
  activeDays: number
  mistakes: number
  questions: number
  /** % correct board questions; null without attempts */
  questionAccuracy: number | null
}

export interface DayStat {
  day: string
  pages: number
  reviews: number
}

export interface WeeklyReport {
  start: string
  end: string
  days: DayStat[]
  totals: WeekTotals
  previous: WeekTotals
  ratings: Record<FsrsRating, number>
  mistakesByReason: Array<{ reason: MistakeReason; count: number }>
  /** chapters with the most mistakes this week */
  weakChapters: Array<{ chapterId: string; count: number }>
  /** board question topics answered this week, lowest accuracy first (≥ 2 attempts) */
  weakTopics: Array<{ topic: string; correct: number; total: number }>
  /** approved cards falling due during the next 7 days (after this week) */
  dueNextWeek: number
}

export interface WeeklyInputs {
  readingLog: ReadingLogEntry[]
  cards: LibraryCard[]
  mistakes: LibraryCardMistake[]
  attempts: BoardQuestionAttempt[]
  questions: Pick<BoardQuestion, 'id' | 'topic'>[]
}

const inRange = (day: string, start: string, end: string) => day >= start && day <= end

function totalsFor(input: WeeklyInputs, start: string, end: string): { totals: WeekTotals; ratings: Record<FsrsRating, number>; perDay: Map<string, DayStat> } {
  const perDay = new Map<string, DayStat>()
  for (let i = 0; i < 7; i++) {
    const day = addDays(start, i)
    perDay.set(day, { day, pages: 0, reviews: 0 })
  }
  for (const r of input.readingLog) {
    const s = perDay.get(r.logDate)
    if (s) s.pages += r.pagesRead
  }
  const ratings: Record<FsrsRating, number> = { again: 0, hard: 0, good: 0, easy: 0 }
  let newCards = 0
  for (const c of input.cards) {
    const history = c.reviewHistory ?? []
    history.forEach((h, idx) => {
      const day = localDay(h.date)
      const s = perDay.get(day)
      if (!s) return
      s.reviews++
      ratings[h.rating]++
      if (idx === 0) newCards++
    })
  }
  const reviews = ratings.again + ratings.hard + ratings.good + ratings.easy
  const mistakes = input.mistakes.filter((m) => inRange(localDay(m.createdAt), start, end)).length
  const attempts = input.attempts.filter((a) => inRange(localDay(a.attemptedAt), start, end))
  const correct = attempts.filter((a) => a.isCorrect).length
  const days = [...perDay.values()]
  return {
    perDay,
    ratings,
    totals: {
      pages: days.reduce((n, d) => n + d.pages, 0),
      reviews,
      recall: reviews ? Math.round(((ratings.good + ratings.easy) / reviews) * 100) : null,
      newCards,
      activeDays: days.filter((d) => d.pages > 0 || d.reviews > 0).length,
      mistakes,
      questions: attempts.length,
      questionAccuracy: attempts.length ? Math.round((correct / attempts.length) * 100) : null,
    },
  }
}

export function buildWeeklyReport(input: WeeklyInputs, anyDayOfWeek: string): WeeklyReport {
  const start = weekStart(anyDayOfWeek)
  const end = addDays(start, 6)
  const cur = totalsFor(input, start, end)
  const prev = totalsFor(input, addDays(start, -7), addDays(start, -1))

  const weekMistakes = input.mistakes.filter((m) => inRange(localDay(m.createdAt), start, end))
  const reasonCount = new Map<MistakeReason, number>()
  const chapterCount = new Map<string, number>()
  for (const m of weekMistakes) {
    reasonCount.set(m.reason, (reasonCount.get(m.reason) ?? 0) + 1)
    chapterCount.set(m.chapterId, (chapterCount.get(m.chapterId) ?? 0) + 1)
  }

  const topicOf = new Map(input.questions.map((q) => [q.id, q.topic]))
  const topicStats = new Map<string, { correct: number; total: number }>()
  for (const a of input.attempts) {
    if (!inRange(localDay(a.attemptedAt), start, end)) continue
    const topic = topicOf.get(a.questionId)
    if (!topic) continue
    const s = topicStats.get(topic) ?? { correct: 0, total: 0 }
    s.total++
    if (a.isCorrect) s.correct++
    topicStats.set(topic, s)
  }

  const nextStart = addDays(end, 1)
  const nextEnd = addDays(end, 7)
  const dueNextWeek = input.cards.filter((c) => c.status === 'approved' && c.reps > 0 && inRange(localDay(c.due), nextStart, nextEnd)).length

  return {
    start,
    end,
    days: [...cur.perDay.values()],
    totals: cur.totals,
    previous: prev.totals,
    ratings: cur.ratings,
    mistakesByReason: [...reasonCount].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    weakChapters: [...chapterCount].map(([chapterId, count]) => ({ chapterId, count })).sort((a, b) => b.count - a.count).slice(0, 3),
    weakTopics: [...topicStats]
      .filter(([, s]) => s.total >= 2)
      .map(([topic, s]) => ({ topic, ...s }))
      .sort((a, b) => a.correct / a.total - b.correct / b.total || b.total - a.total)
      .slice(0, 3),
    dueNextWeek,
  }
}
