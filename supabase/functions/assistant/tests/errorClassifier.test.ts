import { describe, expect, it } from 'vitest'
import { classifyHttp, classifyThrown, cooldownMs, parseRetryAfter, shouldFallback, shouldRetrySame } from '../../_shared/ai/errorClassifier.ts'
import { budgetConfigFromEnv } from '../../_shared/ai/costControl.ts'
import { privacyPolicyFromEnv } from '../../_shared/ai/privacyPolicy.ts'
import { routerConfigFromEnv } from '../../_shared/ai/aiRouter.ts'

const h = (o: Record<string, string>) => new Headers(o)

describe('error classifier', () => {
  it.each([
    [429, '{"error":{"status":"RESOURCE_EXHAUSTED"}}', 'rate_limit', true],
    [429, '{"error":{"message":"Quota exceeded for metric: generate_content_free_tier_requests, limit: 250 per day"}}', 'quota', true],
    [429, '{"error":{"code":"insufficient_quota"}}', 'quota', true],
    [402, '{"error":{"message":"Insufficient credits"}}', 'quota', true],
    [500, 'internal', 'server', true],
    [502, 'bad gateway', 'server', true],
    [503, 'The model is overloaded', 'unavailable', true],
    [504, 'gateway timeout', 'server', true],
    [401, '{"error":"invalid_api_key"}', 'auth', false],
    [403, '{"error":{"status":"PERMISSION_DENIED"}}', 'auth', false],
    [400, '{"error":{"message":"API key not valid. Please pass a valid API key.","details":[{"reason":"API_KEY_INVALID"}]}}', 'auth', false],
    [400, '{"error":{"message":"Invalid JSON payload received"}}', 'bad_request', false],
    [400, '{"error":{"message":"This model does not support tools"}}', 'capability', true],
    [400, '{"error":{"code":"tool_use_failed","message":"Failed to call a function"}}', 'invalid_tool_call', false],
    [404, '{"error":{"message":"model not found"}}', 'config', false],
  ])('%i %s → %s (fallback=%s)', (status, body, kind, fallback) => {
    const e = classifyHttp('gemini', status, body)
    expect(e.kind).toBe(kind)
    expect(shouldFallback(e)).toBe(fallback)
  })

  it('retries the same provider only for transient errors', () => {
    expect(shouldRetrySame(classifyHttp('groq', 503, ''))).toBe(true)
    expect(shouldRetrySame(classifyHttp('groq', 429, ''))).toBe(false)
    expect(shouldRetrySame(classifyHttp('groq', 401, ''))).toBe(false)
  })

  it('parses Retry-After headers, Google RetryInfo and "try again in" text', () => {
    expect(parseRetryAfter(h({ 'retry-after': '12' }), '')).toBe(12_000)
    expect(parseRetryAfter(h({ 'retry-after': new Date(10_000).toUTCString() }), '', 0)).toBe(10_000)
    expect(parseRetryAfter(null, '{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"39s"}')).toBe(39_000)
    expect(parseRetryAfter(null, 'Please try again in 1m2.5s.')).toBe(62_500)
    expect(cooldownMs(classifyHttp('groq', 429, '', h({ 'retry-after': '5' })))).toBe(5000)
    expect(cooldownMs(classifyHttp('groq', 429, ''))).toBe(60_000)
    expect(cooldownMs(classifyHttp('groq', 401, ''))).toBe(0)
    // a repeated transient failure is skipped for 10 minutes; quota/rate limits are unchanged
    expect(cooldownMs(classifyHttp('gemini', 503, ''), true)).toBe(10 * 60_000)
    expect(cooldownMs(classifyHttp('gemini', 503, ''))).toBe(30_000)
    expect(cooldownMs(classifyHttp('groq', 429, ''), true)).toBe(60_000)
  })

  it('network failures and timeouts', () => {
    expect(classifyThrown('openai', new TypeError('fetch failed'), false).kind).toBe('network')
    expect(classifyThrown('openai', new Error('x'), true).kind).toBe('timeout')
    expect(classifyThrown('openai', Object.assign(new Error('t'), { name: 'TimeoutError' }), false).kind).toBe('timeout')
  })
})

describe('configuration from env', () => {
  const env = (o: Record<string, string>) => (n: string) => o[n]

  it('provider order is configurable; unknown names ignored; Anthropic only when listed', () => {
    expect(routerConfigFromEnv(env({})).order).toEqual(['gemini', 'groq', 'openrouter', 'openai'])
    expect(routerConfigFromEnv(env({ AI_PROVIDER_ORDER: 'groq, gemini,foo' })).order).toEqual(['groq', 'gemini'])
    expect(routerConfigFromEnv(env({ AI_MAX_PROVIDER_ATTEMPTS: '3', AI_PROVIDER_TIMEOUT_MS: '9000' }))).toMatchObject({ maxAttempts: 3, timeoutMs: 9000 })
  })

  it('paid usage is off unless explicitly enabled', () => {
    const c = budgetConfigFromEnv(env({}))
    expect(c.allowPaid).toBe(false)
    expect(c.dailyUsd).toBeNull()
    const c2 = budgetConfigFromEnv(env({ AI_ALLOW_PAID_FALLBACK: 'true', AI_DAILY_PAID_BUDGET_USD: '1.5', AI_PRICE_OPENAI_INPUT_PER_MTOK: '2', AI_PRICE_OPENAI_OUTPUT_PER_MTOK: '8' }))
    expect(c2).toMatchObject({ allowPaid: true, dailyUsd: 1.5, prices: { openai: { inPerMtok: 2, outPerMtok: 8 } } })
  })

  it('Patient Mode approvals default to none', () => {
    expect(privacyPolicyFromEnv(env({})).patientApproved.size).toBe(0)
    expect([...privacyPolicyFromEnv(env({ AI_PATIENT_APPROVED_PROVIDERS: 'OpenAI, ' })).patientApproved]).toEqual(['openai'])
  })
})
