// Daily quota handling: Gemini's project-wide daily quota skips the other
// Gemini models and is waited out until midnight Pacific; per-minute limits
// stay per model. No network, no keys.
import { beforeEach, describe, expect, it } from 'vitest'
import { routeOneShot } from '../../_shared/ai/aiRouter.ts'
import { classifyHttp, cooldownMs } from '../../_shared/ai/errorClassifier.ts'
import { _resetHealthMemory } from '../../_shared/ai/providerHealth.ts'
import { _resetGeminiCache, createGeminiTarget } from '../../_shared/ai/providers/gemini.ts'
import { nextPacificMidnight } from '../../_shared/ai/quotaReset.ts'
import { LlmError, routedJsonPlan } from '../../_shared/ai/simpleCalls.ts'
import { estimateTokens } from '../../_shared/ai/tokenEstimate.ts'
import { compatTarget, geminiTarget, HOST, jsonRes, makeDeps, mockFetch } from './helpers.ts'

beforeEach(() => {
  _resetHealthMemory()
  _resetGeminiCache()
})

const DAILY = {
  error: {
    code: 429,
    status: 'RESOURCE_EXHAUSTED',
    message: 'You exceeded your current quota, please check your plan and billing details.',
    details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }, { retryDelay: '39s' }],
  },
}
const PER_MINUTE = {
  error: {
    code: 429,
    status: 'RESOURCE_EXHAUSTED',
    message: 'You exceeded your current quota, please check your plan and billing details.',
    details: [{ violations: [{ quotaId: 'GenerateContentInputTokensPerModelPerMinute-FreeTier' }] }, { retryDelay: '21s' }],
  },
}

describe('quota reset time', () => {
  it('midnight Pacific is 08:00 UTC in winter and 07:00 UTC in summer', () => {
    expect(new Date(nextPacificMidnight(Date.parse('2026-12-03T10:00:00Z'))).toISOString()).toBe('2026-12-04T08:00:00.000Z')
    expect(new Date(nextPacificMidnight(Date.parse('2026-07-01T06:59:00Z'))).toISOString()).toBe('2026-07-01T07:00:00.000Z')
    expect(new Date(nextPacificMidnight(Date.parse('2026-07-01T07:00:00Z'))).toISOString()).toBe('2026-07-02T07:00:00.000Z')
  })
})

describe('classifying Gemini 429s', () => {
  const now = Date.parse('2026-12-03T02:00:00Z')
  it('a daily quota is provider-wide and lasts until the reset (not the 39 s retryDelay)', () => {
    const e = classifyHttp('gemini', 429, JSON.stringify(DAILY), null, now)
    expect(e.kind).toBe('quota')
    expect(e.scope).toBe('provider')
    expect(cooldownMs(e)).toBe(nextPacificMidnight(now) - now)
  })
  it('a per-minute limit stays a short, per-model rate limit', () => {
    const e = classifyHttp('gemini', 429, JSON.stringify(PER_MINUTE), null, now)
    expect(e.kind).toBe('rate_limit')
    expect(e.scope).toBe('model')
    expect(cooldownMs(e)).toBe(21_000)
  })
  it('Groq tokens-per-day is a quota of that model only', () => {
    const e = classifyHttp('groq', 429, '{"error":{"message":"Rate limit reached for model `x` on tokens per day (TPD): Limit 200000. Please try again in 7m12s."}}', null, now)
    expect(e.kind).toBe('quota')
    expect(e.scope).toBe('model')
    expect(cooldownMs(e)).toBe(432_000)
  })
})

describe('router: provider-wide quota', () => {
  it('Gemini model 1 out of daily quota → Gemini model 2 is NOT tried; Groq answers', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, DAILY), jsonRes(429, DAILY)],
      [HOST.groq]: [jsonRes(200, { choices: [{ message: { content: '{"ok":true}' } }], usage: { prompt_tokens: 10, completion_tokens: 3 } })],
    })
    const g2 = createGeminiTarget({ apiKey: 'k', model: 'gemini-test-pro', tier: 'free', timeoutMs: 2000, fetch: m.fetch })
    const { deps, healthBackend } = makeDeps([geminiTarget(m.fetch), g2, compatTarget('groq', m.fetch)])
    const r = await routeOneShot(deps, { mode: 'study', action: 'daily_case', run: (t, s) => t.generateJson({ prompt: 'P', schema: {}, maxOutputTokens: 50 }, s), validate: (x) => x, ownerId: null, conversationId: null })
    expect(r.ok && r.target.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(1)
    expect(r.attempts.map((a) => `${a.model}:${a.outcome}:${a.kind ?? ''}`)).toEqual(['gemini-test-flash:error:quota', 'gemini-test-pro:skipped:cooldown', 'groq-test-model:success:'])
    // both Gemini models cool down until the reset
    for (const k of ['gemini/gemini-test-flash', 'gemini/gemini-test-pro']) expect(healthBackend.rows[k].cooldownUntil).toBeGreaterThanOrEqual(nextPacificMidnight() - 5_000)
  })

  it('every engine limited → LlmError 429 with quota flag and the time the first engine is back', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, DAILY)],
      [HOST.groq]: [jsonRes(429, { error: { message: 'Rate limit reached on tokens per minute (TPM)' } }, { 'retry-after': '40' })],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const lines: string[] = []
    deps.log = (msg) => lines.push(msg)
    const err = await routedJsonPlan(deps, () => ({ system: 'S', prompt: 'P', schema: {}, maxTokens: 50, meta: null }), { maxTokens: 50, deadline: Date.now() + 20_000, action: 'daily_case' }).catch((e) => e)
    expect(err).toBeInstanceOf(LlmError)
    expect(err.status).toBe(429)
    expect(err.extra.quota).toBe(true)
    // Groq is back first (40 s), Gemini only at the reset
    expect(err.extra.retryAt - Date.now()).toBeGreaterThan(35_000)
    expect(err.extra.retryAt - Date.now()).toBeLessThan(45_000)
    // one summary line per attempt: provider, model, input tokens, error code
    const summary = lines.filter((l) => l.startsWith('attempt '))
    expect(summary).toEqual([
      expect.stringMatching(/^attempt provider=gemini model=gemini-test-flash in≈\d+ max_out=50 → error 429 quota \(provider-wide\)$/),
      expect.stringMatching(/^attempt provider=groq model=groq-test-model in≈\d+ max_out=50 → error 429 rate_limit$/),
    ])
    expect(lines.some((l) => l.startsWith('sending provider=groq') && l.includes('est_input_tokens='))).toBe(true)
  })

  it('a plan can refuse an engine: it is skipped without any request', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(200, { candidates: [{ content: { parts: [{ text: '{"a":1}' }] }, finishReason: 'STOP' }] })] })
    const { deps } = makeDeps([compatTarget('groq', m.fetch), geminiTarget(m.fetch)])
    const r = await routedJsonPlan(deps, (t) => (t.provider === 'groq' ? null : { system: 'S', prompt: 'P', schema: {}, maxTokens: 50, meta: t.provider }), { maxTokens: 50, deadline: Date.now() + 20_000, action: 'daily_case' })
    expect(r.provider).toBe('gemini')
    expect(r.meta).toBe('gemini')
    expect(m.count(HOST.groq)).toBe(0)
  })
})

describe('token estimate', () => {
  it('is pessimistic for Persian text', () => {
    expect(estimateTokens('a'.repeat(3300))).toBeGreaterThanOrEqual(1000)
    expect(estimateTokens('ب'.repeat(2000))).toBeGreaterThanOrEqual(1000)
  })
})
