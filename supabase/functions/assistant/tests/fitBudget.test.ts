// Groq free tier: a chat round bigger than the per-minute token limit fails
// with 413. The OpenAI-compatible session shortens tool results (keeping every
// source id) and then old history so the round fits maxInputTokens.
import { describe, expect, it } from 'vitest'
import { createOpenAICompatTarget, fitMessages, shrinkStrings, type OAMessage } from '../../_shared/ai/providers/openaiCompat.ts'
import { estimateTokens } from '../../_shared/ai/tokenEstimate.ts'
import { mockFetch, oCall, oFinish, oText, sse } from './helpers.ts'

const longText = (n: number) => 'Steroid-resistant nephrotic syndrome text. '.repeat(n)

describe('shrinkStrings', () => {
  it('shortens long strings only, keeping keys, ids and numbers', () => {
    const out = shrinkStrings({ id: 'S4', page: 859, results: [{ id: 'S5', text: 'x'.repeat(50) }] }, 10) as { id: string; page: number; results: { id: string; text: string }[] }
    expect(out.id).toBe('S4')
    expect(out.page).toBe(859)
    expect(out.results[0].id).toBe('S5')
    expect(out.results[0].text.startsWith('x'.repeat(10))).toBe(true)
    expect(out.results[0].text).toContain('[shortened]')
  })
})

describe('fitMessages', () => {
  const size = (ms: OAMessage[]) => estimateTokens(...ms.map((m) => m.content ?? '')) + ms.length * 4

  it('leaves a request that already fits untouched', () => {
    const ms: OAMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'q' }]
    expect(fitMessages(ms, new Map(), 0, 1000, 0)).toBe(true)
    expect(ms).toHaveLength(2)
  })

  it('shortens tool results first, and every source id survives', () => {
    const out = { results: Array.from({ length: 8 }, (_, i) => ({ id: `S${i + 1}`, source: 'Avner', text: longText(60) })) }
    const tool: OAMessage = { role: 'tool', tool_call_id: 'c1', content: JSON.stringify(out) }
    const ms: OAMessage[] = [{ role: 'system', content: 'sys' }, { role: 'user', content: 'question' }, tool]
    expect(size(ms)).toBeGreaterThan(6500)
    expect(fitMessages(ms, new Map([[tool, out]]), 0, 6500, 0)).toBe(true)
    expect(size(ms)).toBeLessThanOrEqual(6500)
    for (let i = 1; i <= 8; i++) expect(tool.content).toContain(`"S${i}"`)
    expect(ms).toHaveLength(3)
  })

  it('then drops the oldest history turns, never the system prompt or the question', () => {
    const ms: OAMessage[] = [
      { role: 'system', content: 'sys' },
      { role: 'user', content: longText(200) },
      { role: 'assistant', content: longText(200) },
      { role: 'user', content: 'current question' },
    ]
    expect(fitMessages(ms, new Map(), 0, 3000, 2)).toBe(true)
    expect(ms[0].content).toBe('sys')
    expect(ms[ms.length - 1].content).toBe('current question')
    expect(ms.length).toBeLessThan(4)
  })
})

describe('Groq session with maxInputTokens', () => {
  it('sends a shortened second round instead of failing with 413', async () => {
    const m = mockFetch({
      'api.groq.com': [
        sse([oCall('search_library', '{"terms":["SRNS"]}'), oFinish('tool_calls')]),
        sse([oText('Answer [S1].'), oFinish('stop')]),
      ],
    })
    const t = createOpenAICompatTarget({
      provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'k', model: 'groq-test', tier: 'free', timeoutMs: 2000,
      fetch: m.fetch, supportsTools: true, jsonMode: 'object', maxTokensField: 'max_tokens', streamUsage: false, maxInputTokens: 6500,
    })
    const s = t.createSession({ system: 'sys', history: [], userTurn: 'q', tools: [{ name: 'search_library', description: 'd', parameters: { type: 'object', properties: {} } }], effort: 'low', maxOutputTokens: 1000 })
    const ctrl = new AbortController()
    const r1 = await s.round(() => {}, ctrl.signal)
    expect(r1.stop).toBe('tool_calls')
    const output = { results: Array.from({ length: 8 }, (_, i) => ({ id: `S${i + 1}`, text: longText(60) })) }
    s.submitToolResults([{ call: r1.toolCalls[0], output, isError: false }])
    const r2 = await s.round(() => {}, ctrl.signal)
    expect(r2.text).toBe('Answer [S1].')
    const sent = m.calls[1].body.messages as OAMessage[]
    expect(estimateTokens(...sent.map((x) => x.content ?? ''))).toBeLessThan(6500)
    const toolMsg = sent.find((x) => x.role === 'tool')!
    expect(toolMsg.content).toContain('"S8"')
    expect(toolMsg.content).toContain('[shortened]')
  })
})
