// «استاد» (mentor) on the Today page — pure logic, no Supabase.
//
// From the user's own board-question history it finds:
//   • weak areas: groups (chapter, or topic when a question has no chapter)
//     where the last answer to each attempted question is right < 70% of the time
//   • a daily warm-up: 3 "open" mistakes (last answer wrong), weakest areas
//     first. The pick ignores today's attempts so it stays the same all day,
//     and it varies from day to day.

export interface MentorAttempt {
  questionId: string
  /** local day, YYYY-MM-DD */
  day: string
  /** ISO timestamp, for ordering */
  at: string
  isCorrect: boolean
}

export interface MentorQuestion {
  id: string
  groupKey: string
  groupLabel: string
}

export interface WeakArea {
  key: string
  label: string
  attempted: number
  correct: number
  /** 0–100 */
  percent: number
}

export const WEAK_MIN_ATTEMPTED = 2
export const WEAK_BELOW_PERCENT = 70
export const WARMUP_SIZE = 3

/** last answer (right/wrong) per question, from attempts before `beforeDay` */
export function lastResults(attempts: MentorAttempt[], beforeDay?: string): Map<string, boolean> {
  const sorted = [...attempts].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const last = new Map<string, boolean>()
  for (const a of sorted) {
    if (beforeDay && a.day >= beforeDay) continue
    last.set(a.questionId, a.isCorrect)
  }
  return last
}

export function weakAreas(
  attempts: MentorAttempt[],
  questions: Map<string, MentorQuestion>,
  limit = 3
): WeakArea[] {
  const last = lastResults(attempts)
  const groups = new Map<string, WeakArea>()
  for (const [qid, ok] of last) {
    const q = questions.get(qid)
    if (!q) continue
    const g = groups.get(q.groupKey) ?? { key: q.groupKey, label: q.groupLabel, attempted: 0, correct: 0, percent: 0 }
    g.attempted++
    if (ok) g.correct++
    groups.set(q.groupKey, g)
  }
  const out: WeakArea[] = []
  for (const g of groups.values()) {
    g.percent = Math.round((100 * g.correct) / g.attempted)
    if (g.attempted >= WEAK_MIN_ATTEMPTED && g.percent < WEAK_BELOW_PERCENT) out.push(g)
  }
  out.sort((a, b) => a.percent - b.percent || b.attempted - a.attempted || a.label.localeCompare(b.label))
  return out.slice(0, limit)
}

/** small stable string hash, so the warm-up order changes by day */
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function pickWarmup(
  attempts: MentorAttempt[],
  questions: Map<string, MentorQuestion>,
  day: string,
  size = WARMUP_SIZE
): string[] {
  const last = lastResults(attempts, day)
  const open = [...last].filter(([qid, ok]) => !ok && questions.has(qid)).map(([qid]) => qid)
  if (!open.length) return []
  // weakest areas first, judged on the same before-today history
  const before = attempts.filter((a) => a.day < day)
  const rank = new Map(weakAreas(before, questions, Infinity).map((w, i) => [w.key, i]))
  const r = (qid: string) => rank.get(questions.get(qid)!.groupKey) ?? Number.MAX_SAFE_INTEGER
  open.sort((a, b) => r(a) - r(b) || hash(day + a) - hash(day + b))
  return open.slice(0, size)
}

/** how many of the warm-up questions were answered today */
export function warmupDoneCount(attempts: MentorAttempt[], warmup: string[], day: string): number {
  const ids = new Set(warmup)
  return new Set(attempts.filter((a) => a.day === day && ids.has(a.questionId)).map((a) => a.questionId)).size
}

const CLOSED = new Set(['resolved', 'done', 'closed'])

export function isOpenGap(status: string | null | undefined): boolean {
  return !CLOSED.has((status ?? '').toLowerCase())
}
