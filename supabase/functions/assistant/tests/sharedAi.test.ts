// Multi-Engine for the other functions: daily case / chapter suggestions
// (single-shot calls), "request too large" fallback, same-provider model
// hopping, and Groq speech-to-text as the dictation backup. All mocked.
import { beforeEach, describe, expect, it } from 'vitest'
import { routeChat } from '../../_shared/ai/aiRouter.ts'
import { classifyHttp, shouldFallback } from '../../_shared/ai/errorClassifier.ts'
import { _resetHealthMemory } from '../../_shared/ai/providerHealth.ts'
import { _resetGeminiCache, createGeminiTarget } from '../../_shared/ai/providers/gemini.ts'
import { LlmError, perCallTimeout, routedJson, routedText } from '../../_shared/ai/simpleCalls.ts'
import { TOOL_NAMES } from '../../_shared/ai/toolDefinitions.ts'
import { transcribe } from '../transcribe.ts'
import { compatTarget, geminiTarget, HOST, jsonRes, makeDeps, mockFetch, oFinish, oText, sse } from './helpers.ts'

beforeEach(() => {
  _resetHealthMemory()
  _resetGeminiCache()
})

const SCHEMA = { type: 'object', required: ['score'], properties: { score: { type: 'integer' } } }
const opts = (ms = 60_000) => ({ maxTokens: 500, deadline: Date.now() + ms, mode: 'study' as const, action: 'daily_case' as const })

describe('single-shot calls (daily case, chapter suggestions)', () => {
  it('passes the system instruction natively and falls back Gemini 429 → Groq', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(429, { error: { status: 'RESOURCE_EXHAUSTED' } })],
      [HOST.groq]: [jsonRes(200, { choices: [{ message: { content: '{"score": 7}' } }], usage: { prompt_tokens: 10, completion_tokens: 3 } })],
    })
    const { deps, usage } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const r = await routedJson<{ score: number }>(deps, 'You grade answers.', 'Grade this.', SCHEMA, opts())
    expect(r.value.score).toBe(7)
    expect(r.modelLabel).toBe('groq:groq-test-model')
    const g = m.calls[0].body as { systemInstruction: { parts: { text: string }[] } }
    expect(g.systemInstruction.parts[0].text).toBe('You grade answers.')
    const o = m.calls[1].body as { messages: { role: string; content: string }[]; response_format: unknown }
    expect(o.messages[0]).toEqual({ role: 'system', content: 'You grade answers.' })
    expect(o.response_format).toEqual({ type: 'json_object' })
    expect(usage.events.at(-1)).toMatchObject({ action: 'daily_case', provider: 'groq', outcome: 'success' })
  })

  it('Gemini answers directly when available; its model label stays bare', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(200, { candidates: [{ content: { parts: [{ text: '{"score":3}' }] } }] })] })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const r = await routedJson<{ score: number }>(deps, 'S', 'P', SCHEMA, opts())
    expect(r.modelLabel).toBe('gemini-test-flash')
  })

  it('every engine rate-limited → LlmError 429 with a Persian message', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(429, 'RESOURCE_EXHAUSTED')], [HOST.groq]: [jsonRes(429, 'Rate limit reached')] })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const e = await routedText(deps, 'S', 'P', opts()).catch((x) => x)
    expect(e).toBeInstanceOf(LlmError)
    expect((e as LlmError).status).toBe(429)
    expect((e as LlmError).message).toMatch(/موتور/)
  })

  it('an engine timing out / prompt too large → LlmError 504 (daily case then retries with a smaller prompt)', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(503, 'overloaded')], [HOST.groq]: [jsonRes(413, 'Request too large for model')] })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const e = await routedJson(deps, 'S', 'P', SCHEMA, opts()).catch((x) => x)
    expect(e).toBeInstanceOf(LlmError)
    expect((e as LlmError).status).toBe(504)
  })

  it('every engine returned broken JSON → SyntaxError (daily case then retries with feedback)', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(200, { candidates: [{ content: { parts: [{ text: '{"score": 7' }] } }] })],
      [HOST.groq]: [jsonRes(200, { choices: [{ message: { content: 'not json' } }] })],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    await expect(routedJson(deps, 'S', 'P', SCHEMA, opts())).rejects.toBeInstanceOf(SyntaxError)
  })

  it('the first engine cannot eat the whole budget (per-attempt timeout)', () => {
    expect(perCallTimeout(138_000)).toBe(75_900)
    expect(perCallTimeout(60_000)).toBe(33_000)
    expect(perCallTimeout(30_000)).toBe(29_000)
  })
})

describe('router refinements', () => {
  it('413 / context too long → next provider, no cooldown', async () => {
    expect(classifyHttp('groq', 413, 'Request too large for model on tokens per minute (TPM)').kind).toBe('too_large')
    expect(classifyHttp('openai', 400, '{"error":{"code":"context_length_exceeded"}}').kind).toBe('too_large')
    expect(shouldFallback(classifyHttp('groq', 413, ''))).toBe(true)

    const m = mockFetch({
      [HOST.groq]: [jsonRes(413, { error: { message: 'Request too large for model `x` on tokens per minute (TPM): Limit 8000' } })],
      [HOST.openrouter]: [sse([oText('Answer from OpenRouter.'), oFinish('stop')])],
    })
    const { deps, healthBackend } = makeDeps([compatTarget('groq', m.fetch), compatTarget('openrouter', m.fetch)])
    const events: string[] = []
    const r = await routeChat(deps, {
      mode: 'study',
      init: { system: 'S', history: [], userTurn: 'U', tools: [], effort: 'medium', maxOutputTokens: 100 },
      maxToolRounds: 3,
      runTool: async () => null,
      toolNames: TOOL_NAMES,
      send: (e) => events.push(e),
      step: () => {},
      ownerId: null,
      conversationId: null,
    })
    expect(r.ok && r.target.provider).toBe('openrouter')
    expect(m.count(HOST.groq)).toBe(1)
    expect(healthBackend.rows['groq/groq-test-model']).toBeUndefined() // small requests can still use Groq
  })

  it('overloaded model → next model of the same provider straight away (no wasted retry)', async () => {
    const m = mockFetch({
      'models/model-a:': [jsonRes(503, 'The model is overloaded')],
      'models/model-b:': [jsonRes(200, { candidates: [{ content: { parts: [{ text: '{"score":1}' }] } }] })],
    })
    const a = createGeminiTarget({ apiKey: 'k', model: 'model-a', tier: 'free', timeoutMs: 2000, fetch: m.fetch })
    const b = createGeminiTarget({ apiKey: 'k', model: 'model-b', tier: 'free', timeoutMs: 2000, fetch: m.fetch })
    const { deps } = makeDeps([a, b])
    const r = await routedJson<{ score: number }>(deps, 'S', 'P', SCHEMA, opts())
    expect(r.model).toBe('model-b')
    expect(m.count('model-a')).toBe(1)
  })

  it('the last model of a provider still gets its one retry before moving on', async () => {
    const m = mockFetch({
      [HOST.gemini]: [jsonRes(503, 'overloaded')],
      [HOST.groq]: [jsonRes(200, { choices: [{ message: { content: 'ok' } }] })],
    })
    const { deps } = makeDeps([geminiTarget(m.fetch), compatTarget('groq', m.fetch)])
    const r = await routedText(deps, 'S', 'P', opts())
    expect(r.provider).toBe('groq')
    expect(m.count(HOST.gemini)).toBe(2)
  })
})

describe('dictation backup: Groq speech-to-text', () => {
  const groq = { apiKey: 'test-groq', model: 'whisper-test' }
  const audio = btoa('RIFF fake wav')

  it('every Gemini model busy → Groq transcribes', async () => {
    const calls: { url: string; body: unknown }[] = []
    const fetchFn = async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body })
      if (url.includes(HOST.gemini)) return jsonRes(429, 'RESOURCE_EXHAUSTED')
      return jsonRes(200, { text: ' سلام prednisolone ' })
    }
    const [status, out] = await transcribe({ audio, mimeType: 'audio/wav' }, { apiKey: 'k', models: async () => ['g1', 'g2'], fetch: fetchFn, groq })
    expect(status).toBe(200)
    expect(out.text).toBe('سلام prednisolone')
    const last = calls.at(-1)!
    expect(last.url).toBe('https://api.groq.com/openai/v1/audio/transcriptions')
    const form = last.body as FormData
    expect(form.get('model')).toBe('whisper-test')
    expect((form.get('file') as File).name).toBe('audio.wav')
  })

  it('Gemini key rejected (not a temporary error) → no silent switch', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(400, 'API key not valid')], [HOST.groq]: [jsonRes(200, { text: 'x' })] })
    const [status] = await transcribe({ audio }, { apiKey: 'k', models: async () => ['g1'], fetch: m.fetch, groq })
    expect(status).toBe(502)
    expect(m.count(HOST.groq)).toBe(0)
  })

  it('without GROQ_TRANSCRIBE_MODEL the behaviour is exactly as before (Gemini only)', async () => {
    const m = mockFetch({ [HOST.gemini]: [jsonRes(503, 'busy')] })
    const [status, out] = await transcribe({ audio }, { apiKey: 'k', models: async () => ['g1'], fetch: m.fetch, groq: { apiKey: 'test-groq', model: undefined } })
    expect(status).toBe(502)
    expect(String(out.error)).toContain('شلوغ')
  })

  it('works with only Groq configured', async () => {
    const m = mockFetch({ [HOST.groq]: [jsonRes(200, { text: 'متن' })] })
    const [status, out] = await transcribe({ audio }, { apiKey: undefined, models: async () => [], fetch: m.fetch, groq })
    expect(status).toBe(200)
    expect(out.text).toBe('متن')
  })
})


describe('consult identifiers (patients not in the list)', () => {
  it('splits names into tokens, keeps file numbers, ignores junk', async () => {
    const { extraIdentifierTokens, leaks, scrub } = await import('../../_shared/ai/privacyPolicy.ts')
    const toks = extraIdentifierTokens(['  آرین محمدی ', '458812', '', 42, null, 'x'])
    expect(toks.sort()).toEqual(['458812', 'آرین', 'محمدی'].sort())
    const text = 'بیمار آرین محمدی با شماره پرونده 458812 بستری است'
    const s = scrub(text, toks)
    expect(s.hits).toBe(3)
    expect(leaks(s.text, toks)).toEqual([])
    expect(extraIdentifierTokens('not a list')).toEqual([])
    expect(extraIdentifierTokens(Array.from({ length: 50 }, (_, i) => `name${i}`))).toHaveLength(10)
  })
})
