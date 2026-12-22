import type { CaseAttempt, CaseDifficulty, CaseSource, DailyCase, StageResponse } from '../types/dailyCase'

export const STAGE_COUNT = 7
/** Each hint costs this fraction of that stage's points. */
export const HINT_PENALTY = 0.25
/** Completed cases scoring below this go to the Leitner review queue. */
export const REVIEW_THRESHOLD = 70

export const DIFFICULTY_LABEL: Record<CaseDifficulty, string> = {
  moderate: 'Moderate',
  hard: 'Hard',
  'board-killer': 'Board-killer',
}

export const CATEGORY_LABEL: Record<string, string> = {
  glomerular: 'Glomerular',
  tubular: 'Tubular',
  electrolyte: 'Acid–base & electrolytes',
  cakut: 'CAKUT / VUR / UTI',
  aki: 'AKI',
  ckd: 'CKD / MBD / dialysis',
  hypertension: 'Hypertension',
  cystic: 'Cystic diseases',
  genetic: 'Genetic / syndromic',
  transplant: 'Transplantation',
  neonatal: 'Neonatal',
  stones: 'Stones',
}

/** Points one stage earns, 0..1 of its share: skipped = 0, each hint −25 % (floor 0). */
export function stagePoints(r: StageResponse): number {
  if (r.skipped || !r.feedback) return 0
  const raw = Math.max(0, Math.min(10, r.feedback.score)) / 10
  return Math.max(0, raw - HINT_PENALTY * r.hints * raw)
}

/** 0–100, all stages weighted equally. */
export function caseScore(responses: StageResponse[], stageCount = STAGE_COUNT): number {
  if (!stageCount) return 0
  const total = responses.slice(0, stageCount).reduce((sum, r) => sum + stagePoints(r), 0)
  return Math.round((100 * total) / stageCount)
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** Today's date in Asia/Tehran (the case calendar). */
export function tehranToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/**
 * Consecutive days (ending today, or yesterday if today's case isn't done
 * yet) on which the daily case was completed.
 */
export function caseStreak(completedDates: Iterable<string>, today: string): number {
  const done = new Set(completedDates)
  let day = done.has(today) ? today : addDaysIso(today, -1)
  let n = 0
  while (done.has(day)) {
    n++
    day = addDaysIso(day, -1)
  }
  return n
}

/** Best completed score per case (re-solves don't lower it). */
export function bestScores(attempts: CaseAttempt[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const a of attempts) {
    if (a.score == null || !a.completedAt) continue
    out.set(a.caseId, Math.max(out.get(a.caseId) ?? 0, a.score))
  }
  return out
}

export interface TopicStat {
  key: string
  label: string
  cases: number
  avg: number
}

/** Average first-attempt score per topic category, weakest first. */
export function statsByCategory(cases: DailyCase[], attempts: CaseAttempt[]): TopicStat[] {
  const first = new Map<string, CaseAttempt>()
  for (const a of [...attempts].sort((x, y) => x.startedAt.localeCompare(y.startedAt))) {
    if (a.score != null && a.completedAt && !first.has(a.caseId)) first.set(a.caseId, a)
  }
  const acc = new Map<string, number[]>()
  for (const c of cases) {
    const a = first.get(c.id)
    if (!a || a.score == null) continue
    const k = c.topicCategory ?? 'other'
    if (!acc.has(k)) acc.set(k, [])
    acc.get(k)!.push(a.score)
  }
  return [...acc.entries()]
    .map(([key, s]) => ({ key, label: CATEGORY_LABEL[key] ?? key, cases: s.length, avg: Math.round(s.reduce((a, b) => a + b, 0) / s.length) }))
    .sort((a, b) => a.avg - b.avg)
}

export type CaseStatus = 'not-started' | 'in-progress' | 'done'

export function caseStatus(attempts: CaseAttempt[]): { status: CaseStatus; score: number | null } {
  const done = attempts.filter((a) => a.completedAt && a.score != null)
  if (done.length) return { status: 'done', score: Math.max(...done.map((a) => a.score as number)) }
  if (attempts.length) return { status: 'in-progress', score: null }
  return { status: 'not-started', score: null }
}

/** Link into the Library reader for a cited passage (null for drug sources). */
export function sourceHref(s: CaseSource): string | null {
  if (s.kind === 'drug') return '/peds-kb?tab=ref'
  if (!s.chapterId) return null
  return `/academy/reader/${s.chapterId}${s.anchor && s.kind !== 'figure' ? `#${s.anchor}` : ''}`
}


// ---------------------------------------------------------------- generation failures

/** Failed generations older than this many days drop out of every list (the rows stay as a log). */
export const FAILED_VISIBLE_DAYS = 2

/**
 * What the archive lists: never a failed generation as a case card. Failures
 * from the last FAILED_VISIBLE_DAYS days are returned separately so the page
 * can mention them in one line; older ones are dropped.
 */
export function splitArchiveCases<T extends Pick<DailyCase, 'status' | 'caseDate'>>(cases: T[], today: string): { cases: T[]; recentFailures: T[] } {
  const cutoff = addDaysIso(today, -FAILED_VISIBLE_DAYS)
  return {
    cases: cases.filter((c) => c.status !== 'failed'),
    recentFailures: cases.filter((c) => c.status === 'failed' && c.caseDate >= cutoff),
  }
}

/** Turns a raw generation error (daily_cases.error) into one sentence a user can act on. */
export function readableCaseError(raw: string | null | undefined): string {
  const e = String(raw ?? '')
  if (/AI \(429\)|quota|سهمیه|rate.?limit/i.test(e)) return 'سهمیهٔ روزانهٔ هوش مصنوعی پر شده بود. سهمیه حدود ساعت ۱۰:۳۰ تا ۱۱:۳۰ صبح به وقت تهران ریست می‌شود.'
  if (/AI \(50[34]\)|در دسترس نیستند|timed out|timeout/i.test(e)) return 'موتورهای هوش مصنوعی موقتاً در دسترس نبودند یا پاسخشان طول کشید.'
  if (/AI \(401\)/.test(e)) return 'کلید هوش مصنوعی روی سرور معتبر نیست؛ باید در تنظیمات Supabase بررسی شود.'
  if (/failed validation|missing stages|not valid JSON/i.test(e)) return 'خروجی هوش مصنوعی چند بار ناقص بود و کیس ساخته نشد.'
  if (/no statement cites a valid source/i.test(e)) return 'برای این کیس هیچ منبع معتبری از کتابخانه ارجاع داده نشد.'
  if (/too few library passages/i.test(e)) return 'برای موضوع انتخاب‌شده متن کافی در کتابخانه پیدا نشد.'
  if (/سقف زمانی|نیمه‌کاره|could not get a worker/.test(e)) return 'ساخت کیس روی سرور بیش از حد طول کشید و متوقف شد.'
  return 'ساخت کیس ناموفق بود.'
}

/**
 * The case failed because the AI's daily quota was spent. The server marks
 * that error as "AI (429, quota)"; older rows carry the provider's own text.
 */
export function isQuotaError(raw: string | null | undefined): boolean {
  return /AI \(429, quota\)|exceeded your current quota|quota exceeded|insufficient_quota/i.test(String(raw ?? ''))
}

/**
 * Next midnight in Los Angeles after `now` — when Gemini's daily quota resets
 * (11:30 Tehran in winter, 10:30 in summer). Same as nextPacificMidnight() in
 * supabase/functions/_shared/ai/quotaReset.ts.
 */
export function nextQuotaReset(now = Date.now()): number {
  const parts = (ms: number) => {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(ms))
    const get = (t: string) => Number(p.find((x) => x.type === t)?.value)
    return { y: get('year'), m: get('month'), d: get('day'), h: get('hour') }
  }
  const { y, m, d } = parts(now)
  const base = Date.UTC(y, m - 1, d + 1)
  for (const offH of [8, 7]) {
    const t = base + offH * 3600_000
    if (parts(t).h === 0 && t > now) return t
  }
  return base + 8 * 3600_000
}

/**
 * A failed case whose last error was the spent daily quota: until the quota
 * resets, «ساخت دوباره» would only fail again (and spend what is left), so
 * the app holds it. Returns the reset time (epoch ms) or null.
 */
export function quotaBlockedUntil(c: Pick<DailyCase, 'status' | 'error' | 'phaseAt' | 'createdAt'> | null | undefined, now = Date.now()): number | null {
  if (!c || c.status !== 'failed' || !isQuotaError(c.error)) return null
  const failedAt = Date.parse(c.phaseAt ?? c.createdAt)
  if (!Number.isFinite(failedAt)) return null
  const reset = nextQuotaReset(failedAt)
  return reset > now ? reset : null
}

export function quotaBlockedMessage(resetMs: number): string {
  return `سهمیهٔ هوش مصنوعی امروز تمام شده؛ حدود ساعت ${tehranClock(new Date(resetMs).toISOString())} به وقت تهران دوباره ساخته می‌شود.`
}

/** "۱۴:۳۵" in Tehran time, for «تلاش بعدی». */
export function tehranClock(iso: string): string {
  return new Intl.DateTimeFormat('fa-IR', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
}
