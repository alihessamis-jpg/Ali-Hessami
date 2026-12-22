// Board-question search for the global search (search_v2_migration.sql):
// the whole question bank — board exams by year, StatPearls, in-ward exams,
// AI-suggested — with each hit's source and the user's own last attempt.
import { supabase } from '../supabaseClient'

export interface BoardHit {
  id: string
  source: string | null
  type: 'mcq' | 'true_false' | 'fill_blank' | 'matching' | 'essay' | string
  topic: string | null
  chapterId: string | null
  chapterTitle: string | null
  question: string
  options: string[] | null
  correctIndex: number | null
  correctBool: boolean | null
  fillAnswers: string[] | null
  modelAnswer: string | null
  explanation: string | null
  snippet: string
  attempts: number
  lastCorrect: boolean | null
}

export interface BoardSource {
  source: string
  n: number
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function strArray(v: any): string[] | null {
  if (!Array.isArray(v)) return null
  return v.map((x) => (typeof x === 'string' ? x : JSON.stringify(x)))
}

function mapHit(r: any): BoardHit {
  return {
    id: r.question_id ?? r.id,
    source: r.source ?? null,
    type: r.question_type ?? 'mcq',
    topic: r.topic ?? null,
    chapterId: r.chapter_id ?? null,
    chapterTitle: r.chapter_title ?? null,
    question: r.question ?? '',
    options: strArray(r.options),
    correctIndex: r.correct_index ?? null,
    correctBool: r.correct_bool ?? null,
    fillAnswers: strArray(r.fill_answers),
    modelAnswer: r.model_answer ?? null,
    explanation: r.explanation ?? null,
    snippet: r.snippet ?? '',
    attempts: r.attempts ?? 0,
    lastCorrect: r.last_correct ?? null,
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

export async function searchBoardQuestions(q: string, k = 20, sources: string[] | null = null): Promise<BoardHit[]> {
  const { data, error } = await supabase.rpc('search_board_questions', { q, k, sources: sources && sources.length ? sources : null })
  if (error) throw error
  return (data ?? []).map(mapHit)
}

export async function listBoardSources(): Promise<BoardSource[]> {
  const { data, error } = await supabase.rpc('board_question_sources')
  if (error) throw error
  return (data ?? []) as BoardSource[]
}

/** One random approved question (optionally from the given sources) — «🎲 یک سؤال بورد». */
export async function randomBoardQuestion(sources: string[] | null = null): Promise<BoardHit | null> {
  const base = () => {
    let q = supabase.from('board_questions').select('*', { count: 'exact', head: false }).or('review_status.is.null,review_status.eq.approved')
    if (sources && sources.length) q = q.in('source', sources)
    return q
  }
  const { count, error } = await base().limit(1)
  if (error) throw error
  if (!count) return null
  const at = Math.floor(Math.random() * count)
  const { data, error: e2 } = await base().order('id').range(at, at)
  if (e2) throw e2
  const row = data?.[0]
  if (!row) return null
  const { data: att } = await supabase
    .from('board_question_attempts')
    .select('is_correct, attempted_at')
    .eq('question_id', row.id)
    .order('attempted_at', { ascending: false })
  return { ...mapHit(row), attempts: att?.length ?? 0, lastCorrect: att?.[0]?.is_correct ?? null }
}

/** "بورد فوق تخصصی نفرولوژی کودکان - ۱۴۰۲" → "بورد ۱۴۰۲"; other sources shortened for a badge. */
export function shortSource(source: string | null): string {
  if (!source) return 'بانک سؤال'
  const board = /^بورد.*?[-–]\s*([۰-۹0-9]{4})/.exec(source)
  if (board) return `بورد ${board[1]}`
  if (source.startsWith('StatPearls')) return 'StatPearls'
  if (source.startsWith('پیشنهاد هوش')) return 'پیشنهاد AI'
  if (source.includes('درون‌بخشی') || source.includes('درون بخشی')) return 'آزمون درون‌بخشی'
  if (source.includes('بیماران بستری')) return 'کیس‌های بخش'
  return source.length > 22 ? source.slice(0, 22) + '…' : source
}

export const QUESTION_TYPE_LABEL: Record<string, string> = {
  mcq: 'چهارگزینه‌ای',
  true_false: 'صحیح/غلط',
  fill_blank: 'جای خالی',
  matching: 'جورکردنی',
  essay: 'تشریحی',
}
