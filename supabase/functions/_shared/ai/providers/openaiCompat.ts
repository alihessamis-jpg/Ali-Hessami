// OpenAI Chat Completions adapter — shared by OpenAI, Groq and OpenRouter
// (both expose OpenAI-compatible endpoints). Streaming text, function calling
// and tool-result submission use the standard `tools` / `tool_calls` /
// role:"tool" message format.

import { classifyHttp, ProviderError } from '../errorClassifier.ts'
import { toOpenAITools } from '../toolDefinitions.ts'
import {
  ONE_SHOT_MIN_TIMEOUT_MS,
  type ChatSession,
  type FetchLike,
  type JsonRequest,
  type OneShotResult,
  type ProviderId,
  type ProviderTarget,
  type RoundResult,
  type SessionInit,
  type TextRequest,
  type Tier,
  type ToolCall,
  type ToolResult,
} from '../providerTypes.ts'
import { post, postForJson, readSse, stripJsonFence, type HttpOpts } from './http.ts'
import { estimateTokens } from '../tokenEstimate.ts'

export interface OpenAICompatConfig {
  provider: ProviderId
  baseUrl: string
  apiKey: string
  model: string
  tier: Tier
  timeoutMs: number
  fetch: FetchLike
  supportsTools: boolean
  jsonMode: 'schema' | 'object' | 'prompt'
  /** OpenAI's newer models take max_completion_tokens; Groq/OpenRouter take max_tokens */
  maxTokensField: 'max_tokens' | 'max_completion_tokens'
  /** OpenAI & OpenRouter send a final usage chunk only when asked */
  streamUsage: boolean
  extraHeaders?: Record<string, string>
  extraBody?: Record<string, unknown>
  /**
   * Chat only: estimated input tokens one request may carry (e.g. Groq's free
   * tier rejects a request bigger than its per-minute token limit with 413).
   * When a round would exceed it, tool results are shortened (every source
   * keeps its id) and then the oldest history turns are dropped.
   */
  maxInputTokens?: number
}

export interface OAMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
  tool_call_id?: string
}

interface OAChunk {
  error?: { code?: number | string; message?: string; metadata?: unknown }
  choices?: {
    delta?: {
      content?: string | null
      tool_calls?: { index: number; id?: string; function?: { name?: string; arguments?: string } }[]
    }
    finish_reason?: string | null
  }[]
  usage?: { prompt_tokens?: number; completion_tokens?: number; prompt_tokens_details?: { cached_tokens?: number } } | null
  x_groq?: { usage?: { prompt_tokens?: number; completion_tokens?: number } }
}

/** Strings shortened to the given length (recursively); ids, numbers and keys are kept. */
export function shrinkStrings(v: unknown, max: number): unknown {
  if (typeof v === 'string') return v.length > max ? `${v.slice(0, max)} …[shortened]` : v
  if (Array.isArray(v)) return v.map((x) => shrinkStrings(x, max))
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shrinkStrings(x, max)]))
  return v
}

const SHRINK_STEPS = [1500, 800, 400, 200]

/**
 * Shortens a conversation in place until it is estimated to fit `budget`
 * input tokens: first the text of tool results (step by step, every result
 * keeps its source id), then the oldest history turns. The system prompt and
 * the current user turn are never touched. Returns false if it still does not fit.
 */
export function fitMessages(messages: OAMessage[], toolOutputs: Map<OAMessage, unknown>, fixedTokens: number, budget: number, firstDroppable: number): boolean {
  const size = () => fixedTokens + estimateTokens(...messages.map((m) => (m.content ?? '') + (m.tool_calls ? JSON.stringify(m.tool_calls) : ''))) + messages.length * 4
  if (size() <= budget) return true
  for (const max of SHRINK_STEPS) {
    for (const [m, out] of toolOutputs) m.content = JSON.stringify(shrinkStrings(out, max))
    if (size() <= budget) return true
  }
  // oldest prior turns (between the system prompt and the current user turn)
  let n = firstDroppable
  while (n > 1 && size() > budget) {
    messages.splice(1, 1)
    n--
  }
  return size() <= budget
}

function parseArgs(raw: string): Record<string, unknown> | null {
  if (!raw.trim()) return {}
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export function createOpenAICompatTarget(cfg: OpenAICompatConfig): ProviderTarget {
  const headers = { Authorization: `Bearer ${cfg.apiKey}`, ...(cfg.extraHeaders ?? {}) }
  const url = `${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`
  const http = (signal: AbortSignal): HttpOpts => ({ provider: cfg.provider, fetch: cfg.fetch, timeoutMs: cfg.timeoutMs, signal })

  function midStreamError(err: NonNullable<OAChunk['error']>): ProviderError {
    const status = typeof err.code === 'number' ? err.code : 500
    return classifyHttp(cfg.provider, status, JSON.stringify(err), null)
  }

  async function oneShot(
    req: { prompt: string; system?: string; timeoutMs?: number },
    maxTokens: number,
    extra: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<OneShotResult> {
    const messages: OAMessage[] = [...(req.system ? [{ role: 'system' as const, content: req.system }] : []), { role: 'user', content: req.prompt }]
    const j = await postForJson<{ choices?: { message?: { content?: string | null } }[]; usage?: OAChunk['usage']; error?: OAChunk['error'] }>(
      { ...http(signal), timeoutMs: req.timeoutMs ?? Math.max(cfg.timeoutMs, ONE_SHOT_MIN_TIMEOUT_MS) },
      url,
      headers,
      { model: cfg.model, messages, [cfg.maxTokensField]: maxTokens, ...(cfg.extraBody ?? {}), ...extra },
    )
    if (j.error) throw midStreamError(j.error)
    return {
      text: String(j.choices?.[0]?.message?.content ?? ''),
      usage: { input: j.usage?.prompt_tokens ?? 0, output: j.usage?.completion_tokens ?? 0 },
    }
  }

  return {
    provider: cfg.provider,
    model: cfg.model,
    tier: cfg.tier,
    supportsTools: cfg.supportsTools,
    jsonMode: cfg.jsonMode,

    createSession(init: SessionInit): ChatSession {
      const messages: OAMessage[] = [
        { role: 'system', content: init.system },
        ...init.history.map((h): OAMessage => ({ role: h.role, content: h.text })),
        { role: 'user', content: init.userTurn },
      ]
      const tools = toOpenAITools(init.tools)
      const toolOutputs = new Map<OAMessage, unknown>()
      const toolsTokens = tools.length ? estimateTokens(JSON.stringify(tools)) : 0
      // history turns that may be dropped to fit maxInputTokens (index 1 .. n)
      let droppable = init.history.length
      let lastCalls: ToolCall[] = []
      let lastText = ''
      return {
        async round(onDelta, signal): Promise<RoundResult> {
          const o = http(signal)
          if (cfg.maxInputTokens) {
            const before = messages.length
            fitMessages(messages, toolOutputs, toolsTokens, cfg.maxInputTokens, droppable)
            droppable -= before - messages.length
          }
          const { res, ctrl } = await post(o, url, headers, {
            model: cfg.model,
            messages,
            ...(tools.length ? { tools, tool_choice: 'auto' } : {}),
            [cfg.maxTokensField]: init.maxOutputTokens,
            stream: true,
            ...(cfg.streamUsage ? { stream_options: { include_usage: true } } : {}),
            ...(cfg.extraBody ?? {}),
          })
          let text = ''
          let finish = ''
          const usage = { input: 0, output: 0, cacheRead: 0 }
          const acc = new Map<number, { id: string; name: string; args: string }>()
          await readSse(o, res, ctrl, (data) => {
            if (data === '[DONE]') return
            let j: OAChunk
            try {
              j = JSON.parse(data)
            } catch {
              return
            }
            if (j.error) throw midStreamError(j.error)
            const ch = j.choices?.[0]
            const d = ch?.delta
            if (typeof d?.content === 'string' && d.content) {
              text += d.content
              onDelta(d.content)
            }
            for (const tc of d?.tool_calls ?? []) {
              const cur = acc.get(tc.index) ?? { id: '', name: '', args: '' }
              if (tc.id) cur.id = tc.id
              if (tc.function?.name) cur.name += tc.function.name
              if (tc.function?.arguments) cur.args += tc.function.arguments
              acc.set(tc.index, cur)
            }
            if (ch?.finish_reason) finish = ch.finish_reason
            const u = j.usage ?? j.x_groq?.usage
            if (u) {
              usage.input = u.prompt_tokens ?? usage.input
              usage.output = u.completion_tokens ?? usage.output
              usage.cacheRead = (u as OAChunk['usage'])?.prompt_tokens_details?.cached_tokens ?? usage.cacheRead
            }
          })
          const toolCalls: ToolCall[] = [...acc.entries()]
            .sort((a, b) => a[0] - b[0])
            .map(([i, c]) => ({ id: c.id || `call_${i}`, name: c.name, args: parseArgs(c.args), rawArgs: c.args }))
          lastCalls = toolCalls
          lastText = text
          if (finish === 'content_filter') return { text, toolCalls: [], stop: 'refusal', usage }
          if (toolCalls.length) return { text, toolCalls, stop: 'tool_calls', usage }
          return { text, toolCalls: [], stop: finish === 'length' ? 'truncated' : '', usage }
        },
        submitToolResults(results: ToolResult[], note?: string) {
          messages.push({
            role: 'assistant',
            content: lastText || null,
            tool_calls: lastCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.rawArgs ?? JSON.stringify(c.args ?? {}) } })),
          })
          for (const r of results) {
            const m: OAMessage = { role: 'tool', tool_call_id: r.call.id, content: JSON.stringify(r.output) }
            messages.push(m)
            toolOutputs.set(m, r.output)
          }
          if (note) messages.push({ role: 'user', content: note })
        },
      }
    },

    async generateJson(req: JsonRequest, signal: AbortSignal): Promise<OneShotResult> {
      const prompt =
        cfg.jsonMode === 'schema'
          ? req.prompt
          : req.schemaHint
            ? `${req.prompt}\n\nReturn ONLY a JSON object of this shape, with no other text:\n${req.schemaHint}`
            : `${req.prompt}\n\nReturn ONLY a JSON object matching this JSON schema, with no other text:\n${JSON.stringify(req.schema)}`
      const extra =
        cfg.jsonMode === 'schema'
          ? { response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: strictSchema(req.schema) } } }
          : cfg.jsonMode === 'object'
            ? { response_format: { type: 'json_object' } }
            : {}
      const r = await oneShot({ ...req, prompt }, req.maxOutputTokens, extra, signal)
      return { ...r, text: stripJsonFence(r.text) }
    },

    generateText(req: TextRequest, signal: AbortSignal): Promise<OneShotResult> {
      return oneShot(req, req.maxOutputTokens, {}, signal)
    },
  }
}

/** OpenAI strict structured outputs: additionalProperties:false and every property required. */
export function strictSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(strictSchema)
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(schema)) {
      // item counts are not accepted by every strict-mode engine (Groq,
      // some OpenRouter models); callers validate counts themselves
      if (k === 'minItems' || k === 'maxItems') continue
      out[k] = strictSchema(v)
    }
    const s = schema as { type?: unknown; properties?: Record<string, unknown> }
    if (s.type === 'object') {
      out.additionalProperties = false
      if (s.properties) out.required = Object.keys(s.properties)
    }
    return out
  }
  return schema
}
