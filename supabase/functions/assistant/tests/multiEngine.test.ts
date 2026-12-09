// Nephron AI Multi-Engine — router, fallback, cost and privacy tests.
// All provider traffic is mocked; no API keys or credits are used.
import { beforeEach, describe, expect, it } from 'vitest'
import { FALLBACK_NOTICE_LIMIT, routeChat, routeOneShot, type ChatRequest } from '../../_shared/ai/aiRouter.ts'
import { buildHistory } from '../conversation.ts'
import { FLASHCARD_SCHEMA, flashcardRows, parseFlashcards } from '../flashcards.ts'
import { _resetHealthMemory, HealthStore, targetKey } from '../../_shared/ai/providerHealth.ts'
import { _resetGeminiCache, createGeminiTarget } from '../../_shared/ai/providers/gemini.ts'
import type { HistoryTurn, Mode } from '../../_shared/ai/providerTypes.ts'
import { TOOL_NAMES, TOOLS } from '../../_shared/ai/toolDefinitions.ts'
import { citedSources, Registry, runTool, validateCitations, type RpcDb, type Source } from '../tools.ts'
import { transcribe } from '../transcribe.ts'
import {
  clientText,
  compatTarget,
  gCall,
  geminiTarget,
  gText,
  hang,
  HOST,
  jsonRes,
  makeDeps,
  mockFetch,
  oCall,
  oFinish,
  oText,
  oUsage,
  PAID_OK,
  sse,
} from './helpers.ts'

beforeEach(() => {
  _resetHealthMemory()
  _resetGeminiCache()
})

// ---- a fake library (the SECURITY INVOKER RPCs) ------------------------------
const LIB_ROW = {
  chunk_id: 'c-1',
  book_title: 'Pediatric Nephrology 8e',
  chapter_id: '11111111-1111-1111-1111-111111111111',
  chapter_number: 18,
  chapter_title: 'Nephrotic Syndrome',
  part_number: null,
  section_idx: 3,
  heading: '## Steroid-resistant NS',
  anchor: 's3',
  page_from: 412,
  page_to: 414,
  content: 'Steroid-resistant nephrotic syndrome is defined as lack of remission after 4 weeks of prednisolone.',
}
function fakeDb(opts: { fail?: boolean } = {}) {
  const calls: { fn: string; args: unknown }[] = []
  const db: RpcDb = {
    rpc(fn, args) {
      calls.push({ fn, args })
      if (opts.fail) return Promise.resolve({ data: null, error: { message: 'connection to database lost' } })
      if (fn === 'search_library') return Promise.resolve({ data: [LIB_ROW], error: null })
      return Promise.resolve({ data: [], error: null })
    },
  }
  return { db, calls }
}

const HISTORY: HistoryTurn[] = [
  { role: 'user', text: 'MODE: study\n\nUSER: What is SRNS?' },
  { role: 'assistant', text: 'SRNS is … [S1]' },
]

function chatReq(mode: Mode = 'study', db: RpcDb = fakeDb().db, reg = new Registry({})) {
  const events: { event: string; data: Record<string, unknown> }[] = []
  const steps: string[] = []
  const req: ChatRequest = {
    mode,
    init: { system: 'SYSTEM', history: HISTORY, userTurn: 'MODE: study\n\nUSER: How is SRNS defined?', tools: TOOLS, effort: 'medium', maxOutputTokens: 1000 },
    maxToolRounds: 10,
    runTool: (name, args) => runTool(name, args, { db: db as never, reg, chapterId: null, topicChapterIds: [], step: (t) => steps.push(t) }),
    toolNames: TOOL_NAMES,
    send: (event, data) => events.push({ event, data: data as Record<string, unknown> }),
    step: (t) => steps.push(t),
    ownerId: 'user-1',
    conversationId: 'conv-1',
  }
  return { req, events, steps, reg }
}

// =============================================================================
describe('routing and fallback', () => {
  it('1. Gemini success', async () => {
    const m = mockFetch({ [HOST.gemini]: [sse([gText('SRNS '), gText('is defined in the library.', 'STOP')])] })
    const { deps, usage } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const { req, events } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.target.provider).toBe('gemini')
    expect(r.text).toBe('SRNS is defined in the library.')
    expect(r.fellBack).toBe(false)
    expect(events.find((e) => e.event === 'provider')?.data).toMatchObject({ provider: 'gemini', label: 'Gemini', fallback: false })
    expect(clientText(events)).toBe('SRNS is defined in the library.')
    expect(usage.events).toHaveLength(1)
    expect(usage.events[0]).toMatchObject({ provider: 'gemini', outcome: 'success', paid: false, costUsd: 0 })
    expect(usage.events[0].usage.input).toBe(100)
  })

  it('2. Gemini 429 → Groq success, with cooldown and Persian notice', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'quota' } }, { 'retry-after': '30' })],
      [HOST.groq]: [sse([oText('Answer from Groq.'), oFinish('stop'), '[DONE]'])],
    })
    const { deps, healthBackend } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const { req, events } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok && r.target.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(1) // a 429 is not retried on the same provider
    const cd = healthBackend.rows['gemini/gemini-test-flash']
    expect(cd.kind).toBe('rate_limit')
    expect(cd.cooldownUntil - Date.now()).toBeGreaterThan(25_000)
    const prov = events.filter((e) => e.event === 'provider')
    expect(prov.at(-1)?.data).toMatchObject({ provider: 'groq', fallback: true, notice: FALLBACK_NOTICE_LIMIT })

    // the next request skips the cooled-down Gemini without calling it
    const m2Count = m.count(HOST.gemini)
    const again = await routeChat(deps, chatReq().req)
    expect(again.ok && again.target.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(m2Count)
  })

  it('3. Gemini timeout → one retry → Groq success', async () => {
    const m = mockFetch({
      [HOST.gemini]: [hang],
      [HOST.groq]: [sse([oText('Groq after timeout.'), oFinish('stop')])],
    })
    const { deps, usage } = makeDeps([geminiTarget(m.fetch, 60), compatTarget('groq', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(2) // first try + one same-provider retry
    expect(usage.events.filter((e) => e.errorKind === 'timeout')).toHaveLength(2)
  })

  it('3c-repeat. Gemini timing out twice → skipped for 10 minutes, so the next question goes straight to Groq', async () => {
    const m = mockFetch({
      [HOST.gemini]: [hang],
      [HOST.groq]: [sse([oText('Groq 1.'), oFinish('stop')]), sse([oText('Groq 2.'), oFinish('stop')])],
    })
    const { deps, healthBackend } = makeDeps([geminiTarget(m.fetch, 60), compatTarget('groq', m.fetch)])
    const first = await routeChat(deps, chatReq().req)
    expect(first.ok && first.target.provider).toBe('groq')
    const cd = healthBackend.rows['gemini/gemini-test-flash']
    expect(cd.kind).toBe('timeout')
    expect(cd.cooldownUntil - Date.now()).toBeGreaterThan(9 * 60_000)

    const calls = m.count(HOST.gemini)
    const second = await routeChat(deps, chatReq().req)
    expect(second.ok && second.target.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(calls) // no new wait on Gemini
  })

  it('3c-once. a single transient failure keeps the short cooldown', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(503, { error: { code: 503, status: 'UNAVAILABLE', message: 'overloaded' } })],
      [HOST.groq]: [sse([oText('Groq.'), oFinish('stop')])],
    })
    const { deps, healthBackend } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)], { retries: 0 })
    await routeChat(deps, chatReq().req)
    const cd = healthBackend.rows['gemini/gemini-test-flash']
    expect(cd.cooldownUntil - Date.now()).toBeLessThanOrEqual(30_000)
  })

  it('3b. a stream that stalls mid-answer counts as a timeout', async () => {
    const m = mockFetch({
      [HOST.gemini]: [sse([gText('partial…')], { hangAfter: 1 })],
      [HOST.groq]: [sse([oText('Complete Groq answer.'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch, 60), compatTarget('groq', m.fetch)], { retries: 0 })
    const { req, events } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok && r.target.provider).toBe('groq')
    expect(clientText(events)).toBe('Complete Groq answer.')
  })

  it('3c. a provider that has not started answering within the first-response limit is dropped early', async () => {
    const m = mockFetch({
      [HOST.gemini]: [hang],
      [HOST.groq]: [sse([oText('Groq was quick.'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch, 5000), compatTarget('groq', m.fetch)], { retries: 0 })
    deps.config.firstResponseMs = 50
    const started = Date.now()
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('groq')
    expect(r.ok && r.attempts[0]).toMatchObject({ provider: 'gemini', outcome: 'error', kind: 'timeout' })
    expect(Date.now() - started).toBeLessThan(2000) // did not wait for the 5 s provider timeout
  })

  it('3d. the first-response limit does not cut off an answer that has already started', async () => {
    const m = mockFetch({ [HOST.gemini]: [sse([gText('Long '), gText('answer.', 'STOP')])] })
    const { deps } = makeDeps([geminiTarget(m.fetch, 5000)])
    deps.config.firstResponseMs = 5000
    const { req, events } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok && r.target.provider).toBe('gemini')
    expect(clientText(events)).toBe('Long answer.')
  })

  it('4b. a provider that keeps failing gives up its other models so the next provider gets a turn', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(503, { error: { message: 'This model is currently experiencing high demand.' } }), hang],
      [HOST.openrouter]: [sse([oText('OpenRouter answered.'), oFinish('stop')])],
    })
    const gemini = (model: string) => createGeminiTarget({ apiKey: 'test-gemini', model, tier: 'free', timeoutMs: 60, fetch: m.fetch })
    const { deps } = makeDeps([gemini('flash-a'), gemini('flash-b'), gemini('flash-c'), gemini('flash-d'), compatTarget('openrouter', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('openrouter')
    expect(m.count(HOST.gemini)).toBe(2) // busy + timeout → Gemini's last two models are skipped
    expect(r.ok && r.attempts.filter((a) => a.provider === 'gemini' && a.outcome === 'skipped')).toHaveLength(2)
  })

  it('4. Groq failure → OpenRouter success', async () => {
    const m = mockFetch({
      [HOST.groq]: [jsonRes(503, { error: { message: 'Service Unavailable' } })],
      [HOST.openrouter]: [sse([oText('From OpenRouter.'), oFinish('stop'), oUsage(50, 5)])],
    })
    const { deps } = makeDeps([compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('openrouter')
    expect(m.count(HOST.groq)).toBe(2) // 503 → one retry → move on
  })

  it('5. all free providers fail → permitted OpenAI fallback, cost recorded', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, { error: { message: 'Resource has been exhausted (e.g. check quota).' } })],
      [HOST.groq]: [jsonRes(429, { error: { message: 'Rate limit reached. Please try again in 7.5s' } })],
      [HOST.openrouter]: [jsonRes(429, { error: { message: 'free-models-per-day' } })],
      [HOST.openai]: [sse([oText('Paid answer.'), oFinish('stop'), oUsage(1000, 200)])],
    })
    const { deps, usage } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch), compatTarget('openai', m.fetch)], { budget: PAID_OK })
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('openai')
    if (!r.ok) return
    // 1000 in × $2/M + 200 out × $8/M
    expect(r.costUsd).toBeCloseTo(0.0036, 6)
    const paid = usage.events.find((e) => e.paid)!
    expect(paid).toMatchObject({ provider: 'openai', outcome: 'success' })
    expect(paid.costUsd).toBeCloseTo(0.0036, 6)
    const body = m.calls.find((c) => c.url.includes(HOST.openai))!.body
    expect(body.max_completion_tokens).toBe(1000)
    expect(body.stream_options).toEqual({ include_usage: true })
  })

  it('6. paid budget exhausted → OpenAI never called, Persian budget message', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, { error: { message: 'quota' } })],
      [HOST.openai]: [sse([oText('should not happen'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('openai', m.fetch)], { budget: PAID_OK, spend: { day: 0.98, month: 3, total: 3 } })
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('budget_exhausted')
    expect(r.message).toContain('سقف بودجه')
    expect(m.count(HOST.openai)).toBe(0)
  })

  it('6b. kill switch off / no price / no daily limit → paid provider never called', async () => {
    for (const budget of [{ ...PAID_OK, allowPaid: false }, { ...PAID_OK, prices: {} }, { ...PAID_OK, dailyUsd: null }]) {
      _resetHealthMemory()
      const m = mockFetch({ [HOST.gemini]: [jsonRes(503, 'overloaded')], [HOST.openai]: [sse([oText('x'), oFinish('stop')])] })
      const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('openai', m.fetch)], { budget })
      const r = await routeChat(deps, chatReq().req)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.code).toBe('paid_disabled')
      expect(m.count(HOST.openai)).toBe(0)
    }
  })

  it('6c. monthly limit and hard ceiling are enforced', async () => {
    for (const spend of [{ day: 0, month: 19.99, total: 20 }, { day: 0, month: 0, total: 99.99 }]) {
      _resetHealthMemory()
      const m = mockFetch({ [HOST.openai]: [sse([oText('x'), oFinish('stop')])] })
      const { deps } = makeDeps([compatTarget('openai', m.fetch)], { budget: PAID_OK, spend })
      const r = await routeChat(deps, chatReq().req)
      expect(r.ok).toBe(false)
      expect(m.count(HOST.openai)).toBe(0)
    }
  })

  it('7. invalid API key → stop, no provider switching', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(400, { error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } })],
      [HOST.groq]: [sse([oText('should not be used'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe('auth')
    expect(r.message).toContain('Gemini')
    expect(r.message).not.toContain('API key not valid') // no raw provider detail to the browser
    expect(m.count(HOST.gemini)).toBe(1)
    expect(m.count(HOST.groq)).toBe(0)
  })

  it('7b. malformed request (400) → no fallback', async () => {
    const m = mockFetch({ [HOST.groq]: [jsonRes(400, { error: { message: "'messages' must contain at least one message" } })], [HOST.openrouter]: [sse([oText('no')])] })
    const { deps } = makeDeps([compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(!r.ok && r.code).toBe('rejected')
    expect(m.count(HOST.openrouter)).toBe(0)
  })

  it('8. invalid tool arguments / DB errors go back to the model — no fallback', async () => {
    // Gemini calls search_library without terms, then answers
    const m = mockFetch({
      [HOST.gemini]: [sse([gCall('search_library', {})]), sse([gText('Could not search.', 'STOP')])],
      [HOST.groq]: [sse([oText('no'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const r = await routeChat(deps, chatReq().req)
    expect(r.ok && r.target.provider).toBe('gemini')
    expect(m.count(HOST.groq)).toBe(0)
    const second = m.calls.filter((c) => c.url.includes(HOST.gemini))[1].body as { contents: { parts: { functionResponse?: { response: { result: unknown } } }[] }[] }
    expect(second.contents.at(-1)!.parts[0].functionResponse!.response.result).toEqual({ error: 'terms required' })

    // OpenAI-compatible: unparseable JSON arguments + a database failure
    _resetHealthMemory()
    const m2 = mockFetch({
      [HOST.groq]: [
        sse([oCall('search_library', '{"terms": ["SRNS"'), oFinish('tool_calls')]),
        sse([oCall('search_library', '{"terms":["SRNS"]}', 'call_o2'), oFinish('tool_calls')]),
        sse([oText('Answer without sources.'), oFinish('stop')]),
      ],
      [HOST.openrouter]: [sse([oText('no')])],
    })
    const { deps: d2 } = makeDeps([compatTarget('groq', m2.fetch), compatTarget('openrouter', m2.fetch)])
    const r2 = await routeChat(d2, chatReq('study', fakeDb({ fail: true }).db).req)
    expect(r2.ok && r2.target.provider).toBe('groq')
    expect(m2.count(HOST.openrouter)).toBe(0)
    const groqCalls = m2.calls.filter((c) => c.url.includes(HOST.groq))
    const toolMsg1 = (groqCalls[1].body.messages as { role: string; content: string }[]).at(-1)!
    expect(toolMsg1.role).toBe('tool')
    expect(toolMsg1.content).toContain('not valid JSON')
    const toolMsg2 = (groqCalls[2].body.messages as { role: string; content: string }[]).at(-1)!
    expect(toolMsg2.content).toContain('tool failed: connection to database lost')
  })

  it('9. partial stream then failure → reset → clean answer from the next provider', async () => {
    const m = mockFetch({
      [HOST.gemini]: [sse([gText('The first half of a Gem'), gText('ini answer')], { failAfter: 1 })],
      [HOST.groq]: [sse([oText('Groq '), oText('full answer.'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)], { retries: 0 })
    const { req, events } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok && r.target.provider).toBe('groq')
    const names = events.map((e) => e.event)
    const firstDelta = names.indexOf('delta')
    const reset = names.indexOf('reset', firstDelta)
    const groqDelta = events.findIndex((e, i) => i > reset && e.event === 'delta')
    expect(firstDelta).toBeGreaterThanOrEqual(0)
    expect(reset).toBeGreaterThan(firstDelta)
    expect(groqDelta).toBeGreaterThan(reset)
    expect(clientText(events)).toBe('Groq full answer.') // never "The first half … Groq full answer."
    if (r.ok) expect(r.text).toBe('Groq full answer.')
  })
})

// =============================================================================
describe('tools and citations across providers', () => {
  const answer = 'SRNS = no remission after 4 weeks [S1]. Invented [S9].'

  it('10a. Gemini: native function declarations, function call, functionResponse with thought signature kept', async () => {
    const m = mockFetch({ [HOST.gemini]: [sse([gCall('search_library', { terms: ['steroid-resistant'] })]), sse([gText(answer, 'STOP')])] })
    const { deps } = makeDeps([geminiTarget(m.fetch)])
    const { req, reg } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok).toBe(true)
    const [first, second] = m.calls.map((c) => c.body as Record<string, any>) // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(first.tools[0].functionDeclarations.map((f: { name: string }) => f.name)).toEqual(TOOLS.map((t) => t.name))
    expect(first.systemInstruction.parts[0].text).toBe('SYSTEM')
    const modelTurn = second.contents.at(-2)
    expect(modelTurn.role).toBe('model')
    expect(modelTurn.parts[0].thoughtSignature).toBe('sig-abc')
    const resp = second.contents.at(-1).parts[0].functionResponse
    expect(resp).toMatchObject({ id: 'call-g1', name: 'search_library' })
    expect(resp.response.result.results[0].id).toBe('S1')
    expect(reg.map.get('S1')?.label).toContain('فصل 18')
  })

  for (const provider of ['groq', 'openrouter'] as const) {
    it(`10b. ${provider}: OpenAI-format tools, tool_calls and role:"tool" results`, async () => {
      const host = HOST[provider]
      const m = mockFetch({
        [host]: [sse([oCall('search_library', '{"terms":["steroid-resistant"]}'), oFinish('tool_calls')]), sse([oText(answer), oFinish('stop')])],
      })
      const { deps } = makeDeps([compatTarget(provider, m.fetch)])
      const { req, reg } = chatReq()
      const r = await routeChat(deps, req)
      expect(r.ok && r.target.provider).toBe(provider)
      const [first, second] = m.calls.map((c) => c.body as Record<string, any>) // eslint-disable-line @typescript-eslint/no-explicit-any
      expect(first.tools[0]).toMatchObject({ type: 'function', function: { name: 'search_library' } })
      expect(first.tools[0].function.parameters.required).toEqual(['terms'])
      expect(first.tool_choice).toBe('auto')
      const msgs = second.messages
      expect(msgs.at(-2)).toMatchObject({ role: 'assistant', tool_calls: [{ id: 'call_o1', function: { name: 'search_library', arguments: '{"terms":["steroid-resistant"]}' } }] })
      expect(msgs.at(-1)).toMatchObject({ role: 'tool', tool_call_id: 'call_o1' })
      expect(JSON.parse(msgs.at(-1).content).results[0].id).toBe('S1')
      expect(reg.map.has('S1')).toBe(true)
    })
  }

  it('11. citations: same source ids whichever provider answers; invented ids dropped', async () => {
    // Gemini runs the search (registers S1), then fails mid-answer; Groq re-runs the same search.
    const m = mockFetch({
      [HOST.gemini]: [sse([gCall('search_library', { terms: ['steroid-resistant'] })]), jsonRes(503, 'overloaded')],
      [HOST.groq]: [sse([oCall('search_library', '{"terms":["steroid-resistant"]}'), oFinish('tool_calls')]), sse([oText(answer), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)], { retries: 0 })
    const { req, reg } = chatReq()
    const r = await routeChat(deps, req)
    expect(r.ok && r.target.provider).toBe('groq')
    expect([...reg.map.keys()]).toEqual(['S1']) // de-duplicated by source key, not re-numbered
    const final = validateCitations(r.ok ? r.text : '', reg)
    expect(final).toBe('SRNS = no remission after 4 weeks [S1]. Invented .')
    const sources = citedSources(final, reg)
    expect(Object.keys(sources)).toEqual(['S1'])
    expect(sources.S1).toMatchObject({ kind: 'lib', chapterId: LIB_ROW.chapter_id, anchor: 's3', heading: 'Steroid-resistant NS' })
    expect(sources.S1.label).toBe('Pediatric Nephrology 8e · فصل 18 · ص ⁦412–414⁩')
  })

  it('11b. citations from earlier turns keep their ids (registry seeded from stored sources)', () => {
    const prior: Record<string, Source> = { S4: { id: 'S4', key: 'lib|old', kind: 'lib', label: 'L', heading: 'H', chapterId: null, anchor: null, text: 't' } }
    const reg = new Registry(prior)
    expect(reg.add({ key: 'lib|new', kind: 'lib', label: 'L2', heading: 'H2', chapterId: null, anchor: null, text: 't2' })).toBe('S5')
    expect(reg.add({ key: 'lib|old', kind: 'lib', label: 'L', heading: 'H', chapterId: null, anchor: null, text: 't' })).toBe('S4')
  })
})

// =============================================================================
describe('Patient Mode privacy', () => {
  it('12. refuses free providers even when listed as approved; nothing is sent', async () => {
    const m = mockFetch({ [HOST.gemini]: [sse([gText('x', 'STOP')])], [HOST.groq]: [sse([oText('x')])], [HOST.openrouter]: [sse([oText('x')])] })
    const targets = [geminiTarget(m.fetch), compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch)]
    for (const approved of [[], ['gemini', 'groq', 'openrouter']] as const) {
      const { deps } = makeDeps(targets, { approved: [...approved], budget: PAID_OK })
      const r = await routeChat(deps, chatReq('patient').req)
      expect(r.ok).toBe(false)
      if (r.ok) return
      expect(r.code).toBe('patient_no_provider')
      expect(r.message).toContain('حریم خصوصی')
    }
    expect(m.calls).toHaveLength(0)
  })

  it('12b. uses only the approved paid provider, skipping free ones', async () => {
    const m = mockFetch({ [HOST.gemini]: [sse([gText('x', 'STOP')])], [HOST.openai]: [sse([oText('Approved engine answer.'), oFinish('stop'), oUsage(10, 10)])] })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('openai', m.fetch)], { approved: ['openai'], budget: PAID_OK })
    const r = await routeChat(deps, chatReq('patient').req)
    expect(r.ok && r.target.provider).toBe('openai')
    expect(m.count(HOST.gemini)).toBe(0)
  })

  it('12c. approved provider but paid kill switch off → refused, nothing sent', async () => {
    const m = mockFetch({ [HOST.openai]: [sse([oText('x')])] })
    const { deps } = makeDeps([compatTarget('openai', m.fetch)], { approved: ['openai'] })
    const r = await routeChat(deps, chatReq('patient').req)
    expect(!r.ok && r.code).toBe('paid_disabled')
    expect(m.calls).toHaveLength(0)
  })
})

// =============================================================================
describe('conversation history', () => {
  it('13. history is rebuilt from stored turns and sent identically to every provider', async () => {
    const stored = [
      { role: 'assistant' as const, content: 'orphan greeting' },
      { role: 'user' as const, content: 'What is SRNS?', meta: { sent: 'MODE: study\n\nUSER: What is SRNS?' } },
      { role: 'assistant' as const, content: 'SRNS is … [S1]' },
    ]
    const history = buildHistory(stored)
    expect(history).toEqual(HISTORY) // leading assistant dropped; user turn replayed as de-identified `sent`
    const snapshot = JSON.stringify(history)

    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, 'RESOURCE_EXHAUSTED')],
      [HOST.groq]: [sse([oText('ok'), oFinish('stop')])],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const { req } = chatReq()
    req.init.history = history
    await routeChat(deps, req)
    expect(JSON.stringify(history)).toBe(snapshot) // not mutated by either session

    const g = m.calls.find((c) => c.url.includes(HOST.gemini))!.body as { contents: { role: string; parts: { text: string }[] }[] }
    const o = m.calls.find((c) => c.url.includes(HOST.groq))!.body as { messages: { role: string; content: string }[] }
    expect(g.contents.map((c) => [c.role === 'model' ? 'assistant' : c.role, c.parts[0].text])).toEqual(o.messages.slice(1).map((x) => [x.role, x.content]))
    expect(o.messages[0]).toEqual({ role: 'system', content: 'SYSTEM' })
    expect(o.messages.at(-1)!.content).toBe(req.init.userTurn)
  })
})

// =============================================================================
describe('flashcards', () => {
  const src: Source[] = [
    { id: 'S1', key: 'lib|c-1', kind: 'lib', label: 'Book · فصل 18', heading: 'SRNS', chapterId: LIB_ROW.chapter_id, anchor: 's3', text: LIB_ROW.content },
  ]
  const good = JSON.stringify({
    cards: [
      { front: 'تعریف SRNS؟', back: 'عدم remission پس از ۴ هفته prednisolone', source_id: 'S1' },
      { front: 'invented', back: 'x', source_id: 'S7' },
      { front: '', back: 'empty front', source_id: 'S1' },
    ],
  })

  it('14a. validation keeps only cards that cite one of the answer’s chapter sources', () => {
    const rows = flashcardRows(parseFlashcards(good)!, src, 'user-1')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ owner_id: 'user-1', chapter_id: LIB_ROW.chapter_id, status: 'suggested', source: 'assistant', source_text: 'Book · فصل 18 — SRNS' })
    expect(parseFlashcards('not json')).toBeNull()
    expect(parseFlashcards('{"foo":1}')).toBeNull()
  })

  it('14b. provider-aware JSON: invalid JSON from Groq → OpenRouter; schema sent natively to Gemini', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, 'RESOURCE_EXHAUSTED')],
      [HOST.groq]: [jsonRes(200, { choices: [{ message: { content: 'Here are cards: {broken' } }], usage: { prompt_tokens: 5, completion_tokens: 5 } })],
      [HOST.openrouter]: [jsonRes(200, { choices: [{ message: { content: '```json\n' + good + '\n```' } }] })],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch)])
    const r = await routeOneShot(deps, {
      mode: 'study',
      action: 'flashcards',
      run: (t, s) => t.generateJson({ prompt: 'P', schema: FLASHCARD_SCHEMA, maxOutputTokens: 100 }, s),
      validate: parseFlashcards,
      ownerId: 'user-1',
      conversationId: 'conv-1',
    })
    expect(r.ok && r.target.provider).toBe('openrouter')
    if (r.ok) expect(flashcardRows(r.value, src, 'user-1')).toHaveLength(1)
    const gBody = m.calls.find((c) => c.url.includes(HOST.gemini))!.body as { generationConfig: Record<string, unknown> }
    expect(gBody.generationConfig).toMatchObject({ responseMimeType: 'application/json', responseSchema: FLASHCARD_SCHEMA })
    const groqBody = m.calls.find((c) => c.url.includes(HOST.groq))!.body as Record<string, unknown>
    expect(groqBody.response_format).toEqual({ type: 'json_object' })
  })

  it('14c. OpenAI gets strict json_schema; flashcards from a patient conversation follow Patient Mode policy', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(200, { candidates: [{ content: { parts: [{ text: good }] } }] })], [HOST.openai]: [jsonRes(200, { choices: [{ message: { content: good } }] })] })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('openai', m.fetch)], { approved: ['openai'], budget: PAID_OK })
    const r = await routeOneShot(deps, {
      mode: 'patient',
      action: 'flashcards',
      run: (t, s) => t.generateJson({ prompt: 'P', schema: FLASHCARD_SCHEMA, maxOutputTokens: 100 }, s),
      validate: parseFlashcards,
      ownerId: 'u',
      conversationId: 'c',
    })
    expect(r.ok && r.target.provider).toBe('openai')
    expect(m.count(HOST.gemini)).toBe(0)
    const rf = (m.calls[0].body as { response_format: { type: string; json_schema: { strict: boolean; schema: { additionalProperties: boolean } } } }).response_format
    expect(rf.type).toBe('json_schema')
    expect(rf.json_schema.strict).toBe(true)
    expect(rf.json_schema.schema.additionalProperties).toBe(false)
  })
})

// =============================================================================
describe('voice transcription (Gemini only)', () => {
  it('15. transcribes with Gemini, moving to the next Gemini model when one is busy', async () => {
    const m = mockFetch({
      'models/busy-model:generateContent': [jsonRes(503, 'overloaded')],
      'models/ok-model:generateContent': [jsonRes(200, { candidates: [{ content: { parts: [{ text: ' سلام prednisolone 2 mg/kg ' }] } }] })],
    })
    const [status, out] = await transcribe({ audio: 'UklGRg==', mimeType: 'audio/wav' }, { apiKey: 'k', models: async () => ['busy-model', 'ok-model'], fetch: m.fetch })
    expect(status).toBe(200)
    expect(out.text).toBe('سلام prednisolone 2 mg/kg')
    const body = m.calls[1].body as { contents: { parts: { inlineData?: { mimeType: string } }[] }[] }
    expect(body.contents[0].parts[0].inlineData?.mimeType).toBe('audio/wav')
    expect(m.calls.every((c) => c.url.includes(HOST.gemini))).toBe(true) // never sent to a text-only provider
  })

  it('15b. input checks unchanged', async () => {
    const deps = { apiKey: 'k', models: async () => ['m'], fetch: mockFetch({}).fetch }
    expect((await transcribe({}, deps))[0]).toBe(400)
    expect((await transcribe({ audio: 'x'.repeat(6_000_001) }, deps))[0]).toBe(413)
    expect((await transcribe({ audio: 'x' }, { ...deps, apiKey: undefined }))[0]).toBe(500)
  })
})

describe('health keys', () => {
  it('cooldowns are per provider/model', () => {
    expect(targetKey({ provider: 'openrouter', model: 'meta/llama:free' })).toBe('openrouter/meta/llama:free')
  })
})

describe('HealthStore repeat failures', () => {
  beforeEach(() => _resetHealthMemory())
  it('reads a recent unresolved transient failure from the table, and forgets it after a success', async () => {
    const now = Date.now()
    const rows = {
      'gemini/a': { cooldownUntil: 0, kind: 'timeout', lastErrorAt: now - 5 * 60_000 },
      'gemini/b': { cooldownUntil: 0, kind: 'timeout', lastErrorAt: now - 5 * 60_000, lastSuccessAt: now - 60_000 },
      'gemini/c': { cooldownUntil: 0, kind: 'timeout', lastErrorAt: now - 40 * 60_000 },
      'groq/d': { cooldownUntil: 0, kind: 'quota', lastErrorAt: now - 60_000 },
    }
    const store = new HealthStore({ load: async () => rows, setCooldown: async () => {}, markSuccess: async () => {} })
    await store.preload(Object.keys(rows))
    expect(store.isRepeatFailure('gemini/a', 'timeout')).toBe(true)
    expect(store.isRepeatFailure('gemini/b', 'timeout')).toBe(false) // succeeded since
    expect(store.isRepeatFailure('gemini/c', 'timeout')).toBe(false) // too long ago
    expect(store.isRepeatFailure('groq/d', 'quota')).toBe(false) // not a transient kind
    expect(store.remaining('gemini/a')).toBe(0) // an expired cooldown is not reloaded as active
    await store.success('gemini/a')
    expect(store.isRepeatFailure('gemini/a', 'timeout')).toBe(false)
  })
})
