import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import type { BoardQuestionAttempt, BoardQuestionAttemptDraft } from '../../types/domain'

interface BoardQuestionAttemptRow {
  id: string
  question_id: string
  selected_index: number
  is_correct: boolean
  attempted_at: string
}

function toDomain(row: BoardQuestionAttemptRow): BoardQuestionAttempt {
  return {
    id: row.id,
    questionId: row.question_id,
    selectedIndex: row.selected_index,
    isCorrect: row.is_correct,
    attemptedAt: row.attempted_at,
  }
}

export async function listBoardQuestionAttempts(): Promise<BoardQuestionAttempt[]> {
  const { data, error } = await supabase
    .from('board_question_attempts')
    .select('*')
    .order('attempted_at', { ascending: true })
  if (error) throw error
  return (data as BoardQuestionAttemptRow[]).map(toDomain)
}

export async function addBoardQuestionAttempt(draft: BoardQuestionAttemptDraft): Promise<BoardQuestionAttempt> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  const { data, error } = await supabase
    .from('board_question_attempts')
    .insert({
      question_id: draft.questionId,
      selected_index: draft.selectedIndex,
      is_correct: draft.isCorrect,
      owner_id: user.id,
    })
    .select()
    .single()
  if (error) throw error
  return toDomain(data as BoardQuestionAttemptRow)
}

export interface WeekBoardMistake {
  questionId: string
  question: string
  chapterId: string | null
  /** last wrong answer in the window */
  wrongAt: string
  /** answered correctly after the last wrong answer */
  fixedSince: boolean
}

/** Board questions answered wrong since `sinceIso` (newest first). */
export async function listBoardMistakesSince(sinceIso: string): Promise<WeekBoardMistake[]> {
  const { data, error } = await supabase
    .from('board_question_attempts')
    .select('question_id, is_correct, attempted_at')
    .gte('attempted_at', sinceIso)
    .order('attempted_at', { ascending: true })
  if (error) throw error
  const byQ = new Map<string, { wrongAt: string | null; fixedSince: boolean }>()
  for (const r of (data ?? []) as { question_id: string; is_correct: boolean; attempted_at: string }[]) {
    const s = byQ.get(r.question_id) ?? { wrongAt: null, fixedSince: false }
    if (!r.is_correct) {
      s.wrongAt = r.attempted_at
      s.fixedSince = false
    } else if (s.wrongAt) s.fixedSince = true
    byQ.set(r.question_id, s)
  }
  const wrong = [...byQ].filter(([, s]) => s.wrongAt)
  if (!wrong.length) return []
  const texts = new Map<string, { question: string; chapter_id: string | null }>()
  const ids = wrong.map(([id]) => id)
  for (let i = 0; i < ids.length; i += 100) {
    const { data: qs, error: qErr } = await supabase
      .from('board_questions')
      .select('id, question, chapter_id')
      .in('id', ids.slice(i, i + 100))
    if (qErr) throw qErr
    for (const q of (qs ?? []) as { id: string; question: string; chapter_id: string | null }[]) texts.set(q.id, q)
  }
  return wrong
    .map(([id, s]) => ({
      questionId: id,
      question: texts.get(id)?.question ?? '(سؤال حذف شده)',
      chapterId: texts.get(id)?.chapter_id ?? null,
      wrongAt: s.wrongAt!,
      fixedSince: s.fixedSince,
    }))
    .sort((a, b) => b.wrongAt.localeCompare(a.wrongAt))
}
