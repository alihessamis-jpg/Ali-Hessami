// Data for the «استاد» card on the Today page (lib/mentor.ts): every board
// question attempt, the topic/chapter of the attempted questions, and the
// open knowledge gaps. Read-only.

import { supabase } from '../supabaseClient'
import { fetchAll } from './fetchAll'
import { listKnowledgeGaps } from './knowledgeGaps'
import { localIsoDate } from '../dailyVerse'
import { isOpenGap, type MentorAttempt, type MentorQuestion } from '../mentor'
import type { KnowledgeGap } from '../../types/domain'

export interface MentorData {
  attempts: MentorAttempt[]
  questions: Map<string, MentorQuestion>
  openGaps: KnowledgeGap[]
}

const CHUNK = 150 // keeps the `in (...)` filter well under URL limits

async function inChunks<T>(ids: string[], run: (part: string[]) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await run(ids.slice(i, i + CHUNK))
    if (error) throw error
    out.push(...((data ?? []) as T[]))
  }
  return out
}

export async function loadMentorData(): Promise<MentorData> {
  const [attemptRows, gaps] = await Promise.all([
    fetchAll<{ question_id: string; attempted_at: string; is_correct: boolean }>(() =>
      supabase.from('board_question_attempts').select('question_id, attempted_at, is_correct').order('attempted_at', { ascending: true }).order('id')
    ),
    listKnowledgeGaps(),
  ])

  const attempts: MentorAttempt[] = attemptRows.map((r) => ({
    questionId: r.question_id,
    at: r.attempted_at,
    day: localIsoDate(new Date(r.attempted_at)),
    isCorrect: r.is_correct,
  }))

  const qids = [...new Set(attempts.map((a) => a.questionId))]
  const qRows = await inChunks<{ id: string; topic: string | null; chapter_id: string | null }>(qids, (part) =>
    supabase.from('board_questions').select('id, topic, chapter_id').in('id', part)
  )
  const chapterIds = [...new Set(qRows.map((r) => r.chapter_id).filter((x): x is string => !!x))]
  const chRows = await inChunks<{ id: string; title: string }>(chapterIds, (part) =>
    supabase.from('library_chapters').select('id, title').in('id', part)
  )
  const chapterTitle = new Map(chRows.map((c) => [c.id, c.title]))

  const questions = new Map<string, MentorQuestion>()
  for (const r of qRows) {
    const title = r.chapter_id ? chapterTitle.get(r.chapter_id) : undefined
    const topic = (r.topic ?? '').trim() || 'بدون موضوع'
    questions.set(r.id, title ? { id: r.id, groupKey: `ch:${r.chapter_id}`, groupLabel: title, chapterId: r.chapter_id } : { id: r.id, groupKey: `t:${topic}`, groupLabel: topic })
  }

  const rank = (p?: string | null) => (p === 'high' ? 0 : p === 'medium' ? 1 : 2)
  const openGaps = gaps.filter((g) => isOpenGap(g.status)).sort((a, b) => rank(a.priority) - rank(b.priority) || (a.date < b.date ? 1 : -1))

  return { attempts, questions, openGaps }
}
