// Daily study plan (برنامه امروز) — pure logic, no Supabase.
//
// The plan is one ordered checklist per day. Each step is ticked
// automatically from data the app already records, or by hand:
//   1. case      — today's daily case finished            (case_attempts.completed_at)
//   2. read      — N pages read today                      (library_reading_log)
//   3. questions — N board questions answered today         (board_question_attempts)
//   4. cards     — due cards reviewed                      (library_cards.review_history)
//   5. weekly    — Fridays only: weekly review of mistakes  (manual)
// Days are local (device) calendar days — the same rule as the verse of the
// day: work done after midnight counts for the new day.

import { addDaysIso } from './dailyVerse'

/** first day of the plan (the evening the user committed to it) */
export const PLAN_START = '2026-12-04'

export type StepKey = 'case' | 'read' | 'questions' | 'cards' | 'weekly'

export interface PlanTargets {
  pages: number
  questions: number
  cards: number
}

/** Week 1 is deliberately light; from week 2 the question target doubles. */
export function targetsForWeek(weekIndex: number): PlanTargets {
  if (weekIndex <= 0) return { pages: 10, questions: 10, cards: 20 }
  return { pages: 15, questions: 20, cards: 20 }
}

/** Order in which focus chapters are studied: weakest areas first. */
export const FOCUS_CHAPTERS: { id: string; title: string; fa: string }[] = [
  { id: '37e84f4c-f865-4a0d-b736-b8dd76c55185', title: 'Adequacy of Dialysis', fa: 'کفایت دیالیز' },
  { id: 'd0cf1f50-a380-4285-96aa-2286c2effb74', title: 'Peritoneal Dialysis', fa: 'دیالیز صفاقی' },
  { id: 'e1f28859-16f8-4b72-abf5-8146437cb895', title: 'Chronic Hemodialysis in Children', fa: 'همودیالیز مزمن' },
  { id: '932b1b2f-9bf7-4ebc-8435-bab7dd4d2368', title: 'Chronic Kidney Disease – Mineral and Bone Disorder (CKD-MBD)', fa: 'CKD-MBD' },
]

export function daysBetween(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split('-').map(Number)
  const [y2, m2, d2] = toIso.split('-').map(Number)
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000)
}

export function weekIndexFor(day: string, start = PLAN_START): number {
  return Math.max(0, Math.floor(daysBetween(start, day) / 7))
}

/** 0 = Sunday … 5 = Friday (end of the Iranian week) */
export function weekdayOf(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function isFriday(day: string): boolean {
  return weekdayOf(day) === 5
}

/**
 * The chapter to study: the first focus chapter whose questions have not all
 * been answered yet. Attempts made on `day` itself are ignored so the focus
 * stays the same for the whole day.
 */
export function pickFocusChapter(
  questionsByChapter: Map<string, string[]>,
  attempts: { questionId: string; day: string }[],
  day: string
): (typeof FOCUS_CHAPTERS)[number] & { answered: number; total: number } {
  const answered = new Set(attempts.filter((a) => a.day < day).map((a) => a.questionId))
  let last = null as null | ((typeof FOCUS_CHAPTERS)[number] & { answered: number; total: number })
  for (const ch of FOCUS_CHAPTERS) {
    const ids = questionsByChapter.get(ch.id) ?? []
    const done = ids.filter((id) => answered.has(id)).length
    last = { ...ch, answered: done, total: ids.length }
    if (ids.length === 0 || done < ids.length) return last
  }
  return last!
}

/** What happened on one day, counted from the app's own records. */
export interface DayActivity {
  caseDone: boolean
  pages: number
  questions: number
  cardsReviewed: number
  /** Fridays only: distinct board questions answered wrong in the 6 days before */
  weekWrong?: number
  /** Fridays only: how many of those were practised again that Friday */
  weeklyRedo?: number
}

export interface DayStatus {
  day: string
  steps: StepKey[]
  done: Record<StepKey, boolean>
  doneCount: number
  total: number
  /** 0–100 */
  percent: number
}

export function stepsFor(day: string): StepKey[] {
  const base: StepKey[] = ['case', 'read', 'questions', 'cards']
  return isFriday(day) ? [...base, 'weekly'] : base
}

/**
 * Auto-detected completion of each step. `dueCardsNow` is only known for
 * today: when no card is due (none were, or all were reviewed) the cards step
 * counts as done.
 */
export function autoDone(activity: DayActivity, targets: PlanTargets, dueCardsNow: number | null): Record<StepKey, boolean> {
  return {
    case: activity.caseDone,
    read: activity.pages >= targets.pages,
    questions: activity.questions >= targets.questions,
    cards: activity.cardsReviewed >= targets.cards || dueCardsNow === 0,
    weekly: weeklyReviewDone(activity),
  }
}

/**
 * Friday's weekly review counts as done once the week's wrong board
 * questions have been practised again that day: at least 5 of them, or all
 * of them when there were fewer than 5.
 */
export function weeklyReviewDone(activity: DayActivity): boolean {
  const wrong = activity.weekWrong ?? 0
  return wrong > 0 && (activity.weeklyRedo ?? 0) >= Math.min(5, wrong)
}

/**
 * For each Friday in `days`: how many distinct questions were answered wrong
 * in the six days before it, and how many of those were attempted again on
 * the Friday itself.
 */
export function weeklyRedoCounts(
  attempts: { questionId: string; day: string; isCorrect: boolean }[],
  days: string[]
): Map<string, { weekWrong: number; weeklyRedo: number }> {
  const out = new Map<string, { weekWrong: number; weeklyRedo: number }>()
  for (const day of days) {
    if (!isFriday(day)) continue
    const weekStart = addDays(day, -6)
    // wrong at least once this week and not yet answered right again before Friday
    // (the same "open" mistakes the Mistakes page offers to practise again)
    const wrongInWeek = new Set<string>()
    const lastBefore = new Map<string, boolean>()
    for (const a of attempts) {
      if (a.day >= day) continue
      if (!a.isCorrect && a.day >= weekStart) wrongInWeek.add(a.questionId)
      lastBefore.set(a.questionId, a.isCorrect) // attempts are in time order
    }
    const wrong = new Set([...wrongInWeek].filter((q) => lastBefore.get(q) === false))
    const redone = new Set<string>()
    for (const a of attempts) if (a.day === day && wrong.has(a.questionId)) redone.add(a.questionId)
    out.set(day, { weekWrong: wrong.size, weeklyRedo: redone.size })
  }
  return out
}

function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + n))
  return t.toISOString().slice(0, 10)
}

export function dayStatus(day: string, auto: Record<StepKey, boolean>, stored: Partial<Record<StepKey, boolean>>): DayStatus {
  const steps = stepsFor(day)
  const done = { case: false, read: false, questions: false, cards: false, weekly: false } as Record<StepKey, boolean>
  for (const s of steps) done[s] = stored[s] ?? auto[s]
  const doneCount = steps.filter((s) => done[s]).length
  return { day, steps, done, doneCount, total: steps.length, percent: Math.round((doneCount / steps.length) * 100) }
}

/** Plan days from max(PLAN_START, today-6) through today. */
export function lastSevenDays(today: string, start = PLAN_START): string[] {
  const out: string[] = []
  for (let i = 6; i >= 0; i--) {
    const d = addDaysIso(today, -i)
    if (d >= start) out.push(d)
  }
  return out
}

/**
 * Consecutive days, ending today (or yesterday if today's case is not done
 * yet), on which at least the daily case was done — the plan's minimum.
 */
export function minimumStreak(caseDays: Set<string>, today: string): number {
  let d = caseDays.has(today) ? today : addDaysIso(today, -1)
  let n = 0
  while (caseDays.has(d)) {
    n++
    d = addDaysIso(d, -1)
  }
  return n
}
