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
  /** set when the group is a library chapter (lets «امتحانم کن» search it first) */
  chapterId?: string | null
}

export interface WeakArea {
  key: string
  label: string
  chapterId: string | null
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
    const g = groups.get(q.groupKey) ?? { key: q.groupKey, label: q.groupLabel, chapterId: q.chapterId ?? null, attempted: 0, correct: 0, percent: 0 }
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

/**
 * Knowledge-gap topics are typed by hand, so the same subject shows up as
 * «دیالیز صفاقی (Peritoneal Dialysis)» and «Peritoneal Dialysis». Group them
 * by the English name in parentheses when there is one, else the whole text.
 */
export function gapTopicKey(topic: string): { key: string; label: string } {
  const t = topic.trim()
  const m = t.match(/\(([^()]*[A-Za-z][^()]*)\)\s*$/)
  const label = (m ? m[1] : t).trim() || 'بدون موضوع'
  return { key: label.toLowerCase().replace(/\s+/g, ' '), label }
}

export interface GapGroup {
  key: string
  label: string
  count: number
  /** the gaps' own text (newest first), for the drill prompt */
  descriptions: string[]
}

export function groupGaps(gaps: { topic: string; description?: string | null }[]): GapGroup[] {
  const m = new Map<string, GapGroup>()
  for (const g of gaps) {
    const { key, label } = gapTopicKey(g.topic)
    const grp = m.get(key) ?? { key, label, count: 0, descriptions: [] }
    grp.count++
    if (g.description?.trim()) grp.descriptions.push(g.description.trim())
    m.set(key, grp)
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

/** what the «امتحانم کن» button sends to the assistant (tutor mode on) */
export function drillPromptForArea(w: WeakArea): string {
  return `امتحانم کن: «${w.label}». این مبحث جزو نقطه‌ضعف‌های من است (${w.percent}٪ درست در ${w.attempted} سؤال). از پایه تا کاربرد بالینی و سطح بورد، سؤال به سؤال جلو برو و هر جوابم را ارزیابی کن.`
}

export function drillPromptForGaps(g: GapGroup, maxExamples = 3, maxLen = 220): string {
  const ex = g.descriptions
    .slice(0, maxExamples)
    .map((d, i) => `${i + 1}. ${d.length > maxLen ? d.slice(0, maxLen) + '…' : d}`)
    .join('\n')
  return `امتحانم کن: «${g.label}». ${g.count} گپ دانشی باز در این مبحث دارم${ex ? '، مثلاً:\n' + ex + '\n' : '. '}همین نقاط را سؤال به سؤال از من بپرس، هر جوابم را ارزیابی کن و با منبع آموزش بده.`
}
