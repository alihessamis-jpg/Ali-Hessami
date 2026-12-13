// Data for the daily study plan (lib/studyPlan.ts): activity per local day
// from the app's existing tables, plus the study_plan_checks table that keeps
// manual ticks and snapshots of auto-detected steps.

import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import { fetchAll } from './fetchAll'
import { localIsoDate } from '../dailyVerse'
import { FOCUS_CHAPTERS, weeklyRedoCounts, type DayActivity, type StepKey } from '../studyPlan'
import type { LibraryCard } from '../../types/domain'

export interface StoredCheck {
  day: string
  step: StepKey
  done: boolean
  source: 'manual' | 'auto'
}

export interface PlanData {
  /** local day → counted activity */
  activity: Map<string, DayActivity>
  /** local day → step → stored check */
  stored: Map<string, Partial<Record<StepKey, StoredCheck>>>
  /** focus chapter id → its board question ids */
  questionsByChapter: Map<string, string[]>
  /** every attempt with its local day (for picking the focus chapter) */
  attempts: { questionId: string; day: string }[]
}

function emptyActivity(): DayActivity {
  return { caseDone: false, pages: 0, questions: 0, cardsReviewed: 0 }
}

/**
 * Loads everything since `fromDay` (inclusive). Library cards are passed in
 * because the Today page has already loaded all of them.
 */
export async function loadPlanData(fromDay: string, libraryCards: LibraryCard[]): Promise<PlanData> {
  const sinceTs = new Date(`${fromDay}T00:00:00`)
  sinceTs.setDate(sinceTs.getDate() - 1) // a day of slack for time zones
  const since = sinceTs.toISOString()

  const [attemptRows, casesRes, logRes, checksRes, questionsRes] = await Promise.all([
    fetchAll<{ question_id: string; attempted_at: string; is_correct: boolean }>(() =>
      supabase.from('board_question_attempts').select('question_id, attempted_at, is_correct').order('attempted_at', { ascending: true }).order('id')
    ),
    supabase.from('case_attempts').select('completed_at').not('completed_at', 'is', null).gte('completed_at', since),
    supabase.from('library_reading_log').select('log_date, pages_read').gte('log_date', fromDay),
    supabase.from('study_plan_checks').select('day, step, done, source').gte('day', fromDay),
    supabase.from('board_questions').select('id, chapter_id').in('chapter_id', FOCUS_CHAPTERS.map((c) => c.id)),
  ])
  for (const r of [casesRes, logRes, checksRes, questionsRes]) if (r.error) throw r.error

  const activity = new Map<string, DayActivity>()
  const at = (day: string) => {
    let a = activity.get(day)
    if (!a) activity.set(day, (a = emptyActivity()))
    return a
  }

  const attempts = attemptRows.map((r) => ({
    questionId: r.question_id,
    day: localIsoDate(new Date(r.attempted_at)),
    isCorrect: r.is_correct,
  }))
  for (const a of attempts) if (a.day >= fromDay) at(a.day).questions++

  // Friday weekly review: re-practising the week's wrong questions
  const recentDays = [...new Set(attempts.filter((a) => a.day >= fromDay).map((a) => a.day))]
  for (const [day, c] of weeklyRedoCounts(attempts, recentDays)) Object.assign(at(day), c)

  for (const r of (casesRes.data ?? []) as { completed_at: string }[]) {
    const day = localIsoDate(new Date(r.completed_at))
    if (day >= fromDay) at(day).caseDone = true
  }

  for (const r of (logRes.data ?? []) as { log_date: string; pages_read: number }[]) at(r.log_date).pages += r.pages_read

  for (const c of libraryCards) {
    for (const h of c.reviewHistory ?? []) {
      const day = localIsoDate(new Date(h.date))
      if (day >= fromDay) at(day).cardsReviewed++
    }
  }

  const stored = new Map<string, Partial<Record<StepKey, StoredCheck>>>()
  for (const r of (checksRes.data ?? []) as StoredCheck[]) {
    const m = stored.get(r.day) ?? {}
    m[r.step] = r
    stored.set(r.day, m)
  }

  const questionsByChapter = new Map<string, string[]>()
  for (const r of (questionsRes.data ?? []) as { id: string; chapter_id: string }[]) {
    const list = questionsByChapter.get(r.chapter_id) ?? []
    list.push(r.id)
    questionsByChapter.set(r.chapter_id, list)
  }

  return { activity, stored, questionsByChapter, attempts }
}

/** Manual tick / untick of one step. */
export async function setPlanCheck(day: string, step: StepKey, done: boolean): Promise<void> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  const { error } = await supabase
    .from('study_plan_checks')
    .upsert({ owner_id: user.id, day, step, done, source: 'manual', updated_at: new Date().toISOString() }, { onConflict: 'owner_id,day,step' })
  if (error) throw error
}

/**
 * Records steps detected as done today so past days keep them (the cards step
 * depends on what was due, which is not recoverable later). Never overrides a
 * manual entry.
 */
export async function snapshotAutoDone(day: string, steps: StepKey[]): Promise<void> {
  if (!steps.length) return
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) return
  const rows = steps.map((step) => ({ owner_id: user.id, day, step, done: true, source: 'auto', updated_at: new Date().toISOString() }))
  const { error } = await supabase.from('study_plan_checks').upsert(rows, { onConflict: 'owner_id,day,step', ignoreDuplicates: true })
  if (error) throw error
}
