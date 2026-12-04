import { describe, expect, it } from 'vitest'
import { caseScore, caseStreak, isQuotaError, nextQuotaReset, quotaBlockedMessage, quotaBlockedUntil, readableCaseError, splitArchiveCases, stagePoints, statsByCategory, tehranToday } from './dailyCase'
import type { CaseAttempt, DailyCase, StageResponse } from '../types/dailyCase'

const resp = (score: number, hints = 0, skipped = false): StageResponse => ({
  stage: 'presentation',
  answer: 'x',
  choice: null,
  skipped,
  hints,
  feedback: skipped ? null : { score, correct: [], missed: [], comment: '', gradedBy: 'ai' },
  answeredAt: '2026-11-27T00:00:00Z',
})

describe('scoring', () => {
  it('full marks on all 7 stages is 100', () => {
    expect(caseScore(Array.from({ length: 7 }, () => resp(10)))).toBe(100)
  })
  it('skipped stage scores 0 and hints cost 25 % each', () => {
    expect(stagePoints(resp(10, 0, true))).toBe(0)
    expect(stagePoints(resp(10, 1))).toBeCloseTo(0.75)
    expect(stagePoints(resp(8, 2))).toBeCloseTo(0.4)
    expect(stagePoints(resp(10, 5))).toBe(0)
  })
  it('mixes stages', () => {
    const r = [resp(10), resp(5), resp(0, 0, true), resp(10, 1), resp(10), resp(10), resp(10)]
    // (1 + .5 + 0 + .75 + 1 + 1 + 1) / 7 = 0.75
    expect(caseScore(r)).toBe(75)
  })
})

describe('streak', () => {
  it('counts back from today', () => {
    expect(caseStreak(['2026-11-27', '2026-11-26', '2026-11-25', '2026-11-23'], '2026-11-27')).toBe(3)
  })
  it('today not done yet keeps yesterday’s streak', () => {
    expect(caseStreak(['2026-11-26', '2026-11-25'], '2026-11-27')).toBe(2)
  })
  it('crosses month boundaries', () => {
    expect(caseStreak(['2026-12-01', '2026-11-30'], '2026-12-01')).toBe(2)
  })
  it('zero when broken', () => {
    expect(caseStreak(['2026-11-24'], '2026-11-27')).toBe(0)
  })
})

describe('tehranToday', () => {
  it('is UTC+3:30', () => {
    expect(tehranToday(new Date('2026-11-27T20:29:00Z'))).toBe('2026-11-27')
    expect(tehranToday(new Date('2026-11-27T20:31:00Z'))).toBe('2026-11-28')
  })
})

describe('statsByCategory', () => {
  it('uses the first completed attempt and sorts weakest first', () => {
    const mk = (id: string, cat: string) => ({ id, topicCategory: cat }) as DailyCase
    const at = (caseId: string, score: number, startedAt: string) =>
      ({ caseId, score, startedAt, completedAt: startedAt }) as CaseAttempt
    const s = statsByCategory(
      [mk('a', 'tubular'), mk('b', 'glomerular'), mk('c', 'glomerular')],
      [at('a', 90, '1'), at('b', 40, '1'), at('b', 100, '2'), at('c', 60, '1')],
    )
    expect(s.map((x) => [x.key, x.avg])).toEqual([
      ['glomerular', 50],
      ['tubular', 90],
    ])
  })
})

describe('generation failures in the UI', () => {
  const row = (caseDate: string, status: DailyCase['status']) => ({ caseDate, status })

  it('archive never lists a failed case; only the last 2 days of failures are reported', () => {
    const all = [row('2026-12-03', 'failed'), row('2026-12-03', 'ready'), row('2026-12-01', 'failed'), row('2026-11-30', 'failed'), row('2026-11-29', 'ready')]
    const { cases, recentFailures } = splitArchiveCases(all, '2026-12-03')
    expect(cases.map((c) => c.status)).toEqual(['ready', 'ready'])
    expect(recentFailures.map((c) => c.caseDate)).toEqual(['2026-12-03', '2026-12-01'])
  })

  it('turns the three production errors into readable sentences', () => {
    expect(readableCaseError('generate failed validation twice: stages must have exactly 4 items in this order: presentation, exam, labs, imaging')).toContain('ناقص')
    expect(readableCaseError('generate2 failed validation twice: unknown source ids cited: S13')).toContain('ناقص')
    expect(readableCaseError('AI (504): همهٔ موتورهای هوش مصنوعی مجاز موقتاً در دسترس نیستند')).toContain('موقتاً در دسترس نبودند')
    expect(readableCaseError('AI (429): quota')).toContain('سهمیه')
    expect(readableCaseError(null)).toBe('ساخت کیس ناموفق بود.')
  })
})

describe('quota-blocked rebuild', () => {
  const failed = (error: string, at: string) => ({ status: 'failed' as const, error, phaseAt: at, createdAt: at })

  it('the quota resets at midnight Pacific: 11:30 Tehran in winter, 10:30 in summer', () => {
    expect(new Date(nextQuotaReset(Date.parse('2026-12-03T02:00:00Z'))).toISOString()).toBe('2026-12-03T08:00:00.000Z')
    expect(new Date(nextQuotaReset(Date.parse('2026-06-15T09:00:00Z'))).toISOString()).toBe('2026-06-16T07:00:00.000Z')
  })

  it('holds «ساخت دوباره» after a quota failure until the reset, with the Tehran time', () => {
    const c = failed('AI (429, quota): همهٔ موتورهای مجاز موقتاً محدود شده‌اند (پس از 4 تلاش)', '2026-12-03T00:40:00Z')
    const until = quotaBlockedUntil(c, Date.parse('2026-12-03T05:00:00Z'))
    expect(until).toBe(Date.parse('2026-12-03T08:00:00Z'))
    expect(quotaBlockedMessage(until!)).toBe('سهمیهٔ هوش مصنوعی امروز تمام شده؛ حدود ساعت ۱۱:۳۰ به وقت تهران دوباره ساخته می‌شود.')
    // after the reset the button is back
    expect(quotaBlockedUntil(c, Date.parse('2026-12-03T08:01:00Z'))).toBeNull()
  })

  it('other failures never hold the button', () => {
    expect(quotaBlockedUntil(failed('AI (504): timed out', '2026-12-03T00:40:00Z'), Date.parse('2026-12-03T01:00:00Z'))).toBeNull()
    expect(quotaBlockedUntil(failed('AI (429): rate limited', '2026-12-03T00:40:00Z'), Date.parse('2026-12-03T01:00:00Z'))).toBeNull()
    expect(isQuotaError('{"message":"You exceeded your current quota"}')).toBe(true)
  })
})
