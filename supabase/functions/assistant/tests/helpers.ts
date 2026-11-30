// Test helpers: mocked provider HTTP responses (no real API calls, no credits).
import { BudgetGuard, type BudgetConfig, type SpendSummary, type UsageEvent, type UsageStore } from '../../_shared/ai/costControl.ts'
import { HealthStore, type HealthBackend, type HealthRecord } from '../../_shared/ai/providerHealth.ts'
import type { RouterDeps } from '../../_shared/ai/aiRouter.ts'
import type { FetchLike, ProviderId, ProviderTarget } from '../../_shared/ai/providerTypes.ts'
import { createGeminiTarget } from '../../_shared/ai/providers/gemini.ts'
import { createOpenAICompatTarget } from '../../_shared/ai/providers/openaiCompat.ts'

export const enc = new TextEncoder()

/** An SSE response; `failAfter` makes the stream error after that many events. */
export function sse(events: unknown[], opts: { failAfter?: number; hangAfter?: number } = {}): Response {
  let i = 0
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (opts.failAfter !== undefined && i >= opts.failAfter) {
        ctrl.error(new TypeError('network connection reset'))
        return
      }
      if (opts.hangAfter !== undefined && i >= opts.hangAfter) return new Promise(() => {}) // stall forever
      if (i >= events.length) {
        ctrl.close()
        return
      }
      const e = events[i++]
      ctrl.enqueue(enc.encode(`data: ${typeof e === 'string' ? e : JSON.stringify(e)}\n\n`))
    },
  }, { highWaterMark: 0 }) // pull only when read, so an injected failure can't discard unread chunks
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

export function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })
}

/** A fetch that never answers until aborted (for timeout tests). */
export function hang(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_, rej) => {
    init?.signal?.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))
  })
}

export interface Call {
  url: string
  body: Record<string, unknown>
}

/** fetch mock: each provider host gets a queue of handlers; every call is recorded. */
export function mockFetch(routes: Record<string, (FetchLike | Response)[]>) {
  const calls: Call[] = []
  const fn: FetchLike = async (url, init) => {
    let body: Record<string, unknown> = {}
    try {
      if (typeof init?.body === 'string') body = JSON.parse(init.body)
    } catch {
      /* non-JSON body (e.g. a multipart audio upload) */
    }
    calls.push({ url, body })
    const key = Object.keys(routes).find((k) => url.includes(k))
    if (!key) throw new Error(`unexpected fetch ${url}`)
    const q = routes[key]
    const h = q.length > 1 ? q.shift()! : q[0]
    if (!h) throw new Error(`no handler for ${url}`)
    return h instanceof Response ? h.clone() : h(url, init)
  }
  const count = (host: string) => calls.filter((c) => c.url.includes(host)).length
  return { fetch: fn, calls, count }
}

export const HOST = {
  gemini: 'generativelanguage.googleapis.com',
  groq: 'api.groq.com',
  openrouter: 'openrouter.ai',
  openai: 'api.openai.com',
}

export function geminiTarget(fetch: FetchLike, timeoutMs = 2000, tier: 'free' | 'paid' = 'free'): ProviderTarget {
  return createGeminiTarget({ apiKey: 'test-gemini', model: 'gemini-test-flash', tier, timeoutMs, fetch })
}

export function compatTarget(provider: Exclude<ProviderId, 'gemini' | 'anthropic'>, fetch: FetchLike, timeoutMs = 2000): ProviderTarget {
  const base = { groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1', openai: 'https://api.openai.com/v1' }[provider]
  return createOpenAICompatTarget({
    provider,
    baseUrl: base,
    apiKey: `test-${provider}`,
    model: provider === 'openrouter' ? 'vendor/test-model:free' : `${provider}-test-model`,
    tier: provider === 'openai' ? 'paid' : 'free',
    timeoutMs,
    fetch,
    supportsTools: true,
    jsonMode: provider === 'openai' ? 'schema' : 'object',
    maxTokensField: provider === 'openai' ? 'max_completion_tokens' : 'max_tokens',
    streamUsage: provider !== 'groq',
  })
}

// ---- provider wire chunks
export const gText = (text: string, finish?: string) => ({
  candidates: [{ content: { role: 'model', parts: [{ text }] }, ...(finish ? { finishReason: finish } : {}) }],
  ...(finish ? { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 } } : {}),
})
export const gCall = (name: string, args: Record<string, unknown>, id = 'call-g1') => ({
  candidates: [{ content: { role: 'model', parts: [{ functionCall: { id, name, args }, thoughtSignature: 'sig-abc' }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 },
})
export const oText = (text: string, finish: string | null = null) => ({ choices: [{ index: 0, delta: { content: text }, finish_reason: finish }] })
export const oCall = (name: string, args: string, id = 'call_o1') => ({
  choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id, type: 'function', function: { name, arguments: args } }] }, finish_reason: null }],
})
export const oFinish = (reason: string) => ({ choices: [{ index: 0, delta: {}, finish_reason: reason }] })
export const oUsage = (i: number, o: number) => ({ choices: [], usage: { prompt_tokens: i, completion_tokens: o } })

// ---- stores
export function memHealth(): HealthBackend & { rows: Record<string, HealthRecord> } {
  const rows: Record<string, HealthRecord> = {}
  return {
    rows,
    async load(keys) {
      return Object.fromEntries(keys.filter((k) => rows[k]).map((k) => [k, rows[k]]))
    },
    async setCooldown(key, until, kind) {
      rows[key] = { cooldownUntil: until, kind }
    },
    async markSuccess(key) {
      delete rows[key]
    },
  }
}

export function memUsage(spend: SpendSummary = { day: 0, month: 0, total: 0 }): UsageStore & { events: UsageEvent[] } {
  const events: UsageEvent[] = []
  return {
    events,
    async spend() {
      return spend
    },
    async record(e) {
      events.push(e)
    },
  }
}

export const PAID_OK: BudgetConfig = {
  allowPaid: true,
  dailyUsd: 1,
  monthlyUsd: 20,
  ceilingUsd: 100,
  perRequestUsd: 0.05,
  prices: { openai: { inPerMtok: 2, outPerMtok: 8 } },
  modelPrices: {},
}
export const PAID_OFF: BudgetConfig = { ...PAID_OK, allowPaid: false }

export function makeDeps(
  targets: ProviderTarget[],
  opts: { budget?: BudgetConfig; spend?: SpendSummary; approved?: ProviderId[]; health?: ReturnType<typeof memHealth>; retries?: number } = {},
) {
  const usage = memUsage(opts.spend)
  const healthBackend = opts.health ?? memHealth()
  const deps: RouterDeps = {
    targets,
    config: { order: ['gemini', 'groq', 'openrouter', 'openai'], maxAttempts: 8, timeoutMs: 2000, totalDeadlineMs: 30_000, sameProviderRetries: opts.retries ?? 1, retryBaseMs: 0 },
    policy: { patientApproved: new Set(opts.approved ?? []) },
    health: new HealthStore(healthBackend),
    budget: new BudgetGuard(opts.budget ?? PAID_OFF, usage),
    sleep: async () => {},
    random: () => 0,
  }
  return { deps, usage, healthBackend }
}

/** Replays SSE events the way AssistantChat does (delta appends, reset clears). */
export function clientText(events: { event: string; data: { text?: string } }[]): string {
  let text = ''
  for (const e of events) {
    if (e.event === 'delta') text += e.data.text ?? ''
    if (e.event === 'reset') text = ''
  }
  return text
}
