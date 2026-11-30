// Anthropic Messages API — OPTIONAL and opt-in only.
//
// It is never part of the default chain: it is used only when ANTHROPIC_API_KEY
// and ANTHROPIC_MODEL are set AND "anthropic" is listed in AI_PROVIDER_ORDER.
// Billed, so the paid kill switch and budget apply.

import { classifyHttp } from '../errorClassifier.ts'
import { toAnthropicTools } from '../toolDefinitions.ts'
import { ONE_SHOT_MIN_TIMEOUT_MS, type ChatSession, type FetchLike, type JsonRequest, type OneShotResult, type ProviderTarget, type RoundResult, type SessionInit, type TextRequest, type ToolCall, type ToolResult } from '../providerTypes.ts'
import { post, postForJson, readSse, stripJsonFence, type HttpOpts } from './http.ts'
import { modelList, type ProviderFactory } from './common.ts'

const BASE = 'https://api.anthropic.com/v1/messages'

type Block = Record<string, unknown> & { type: string }

export function createAnthropicTarget(cfg: { apiKey: string; model: string; timeoutMs: number; fetch: FetchLike }): ProviderTarget {
  const headers = { 'x-api-key': cfg.apiKey, 'anthropic-version': '2023-06-01' }
  const http = (signal: AbortSignal): HttpOpts => ({ provider: 'anthropic', fetch: cfg.fetch, timeoutMs: cfg.timeoutMs, signal })

  async function oneShot(prompt: string, maxTokens: number, req: { system?: string; timeoutMs?: number }, signal: AbortSignal): Promise<OneShotResult> {
    const o = { ...http(signal), timeoutMs: req.timeoutMs ?? Math.max(cfg.timeoutMs, ONE_SHOT_MIN_TIMEOUT_MS) }
    const j = await postForJson<{ content?: Block[]; usage?: { input_tokens?: number; output_tokens?: number } }>(o, BASE, headers, {
      model: cfg.model,
      max_tokens: maxTokens,
      ...(req.system ? { system: req.system } : {}),
      messages: [{ role: 'user', content: prompt }],
    })
    const text = (j.content ?? []).filter((b) => b.type === 'text').map((b) => String(b.text ?? '')).join('')
    return { text, usage: { input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0 } }
  }

  return {
    provider: 'anthropic',
    model: cfg.model,
    tier: 'paid',
    supportsTools: true,
    jsonMode: 'prompt',
    createSession(init: SessionInit): ChatSession {
      const messages: { role: 'user' | 'assistant'; content: string | Block[] }[] = [
        ...init.history.map((h) => ({ role: h.role, content: h.text })),
        { role: 'user', content: init.userTurn },
      ]
      let lastBlocks: Block[] = []
      return {
        async round(onDelta, signal): Promise<RoundResult> {
          const o = http(signal)
          const { res, ctrl } = await post(o, BASE, headers, {
            model: cfg.model,
            max_tokens: init.maxOutputTokens,
            system: [{ type: 'text', text: init.system, cache_control: { type: 'ephemeral' } }],
            tools: toAnthropicTools(init.tools),
            messages,
            stream: true,
          })
          const blocks: Block[] = []
          const json: string[] = []
          let text = ''
          let stopReason = ''
          const usage = { input: 0, output: 0, cacheRead: 0 }
          await readSse(o, res, ctrl, (raw) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            let e: Record<string, any>
            try {
              e = JSON.parse(raw)
            } catch {
              return
            }
            switch (e.type) {
              case 'error':
                throw classifyHttp('anthropic', e.error?.type === 'overloaded_error' ? 529 : 500, JSON.stringify(e.error ?? {}))
              case 'message_start':
                usage.input = e.message?.usage?.input_tokens ?? 0
                usage.cacheRead = e.message?.usage?.cache_read_input_tokens ?? 0
                break
              case 'content_block_start':
                blocks[e.index] = { ...e.content_block }
                json[e.index] = ''
                break
              case 'content_block_delta': {
                const b = blocks[e.index]
                const d = e.delta ?? {}
                if (d.type === 'text_delta') {
                  b.text = String(b.text ?? '') + d.text
                  text += d.text
                  onDelta(d.text)
                } else if (d.type === 'input_json_delta') json[e.index] += d.partial_json ?? ''
                break
              }
              case 'content_block_stop': {
                const b = blocks[e.index]
                if (b?.type === 'tool_use') {
                  try {
                    b.input = json[e.index] ? JSON.parse(json[e.index]) : {}
                  } catch {
                    b.input = null
                  }
                }
                break
              }
              case 'message_delta':
                stopReason = e.delta?.stop_reason ?? stopReason
                usage.output = e.usage?.output_tokens ?? usage.output
                break
            }
          })
          lastBlocks = blocks.filter(Boolean)
          const toolCalls: ToolCall[] = lastBlocks
            .filter((b) => b.type === 'tool_use')
            .map((b) => ({ id: String(b.id), name: String(b.name), args: (b.input as Record<string, unknown> | null) ?? null }))
          if (stopReason === 'refusal') return { text, toolCalls: [], stop: 'refusal', usage }
          if (toolCalls.length && stopReason === 'tool_use') return { text, toolCalls, stop: 'tool_calls', usage }
          return { text, toolCalls: [], stop: stopReason === 'max_tokens' ? 'truncated' : '', usage }
        },
        submitToolResults(results: ToolResult[], note?: string) {
          messages.push({ role: 'assistant', content: lastBlocks.map((b) => (b.type === 'tool_use' && b.input == null ? { ...b, input: {} } : b)) })
          const content: Block[] = results.map((r) => ({
            type: 'tool_result',
            tool_use_id: r.call.id,
            content: JSON.stringify(r.output),
            ...(r.isError ? { is_error: true } : {}),
          }))
          if (note) content.push({ type: 'text', text: note })
          messages.push({ role: 'user', content })
        },
      }
    },
    async generateJson(req: JsonRequest, signal: AbortSignal) {
      const r = await oneShot(`${req.prompt}\n\nReturn ONLY a JSON object matching this JSON schema, with no other text:\n${JSON.stringify(req.schema)}`, req.maxOutputTokens, req, signal)
      return { ...r, text: stripJsonFence(r.text) }
    },
    generateText(req: TextRequest, signal: AbortSignal) {
      return oneShot(req.prompt, req.maxOutputTokens, req, signal)
    },
  }
}

export const anthropicFactory: ProviderFactory = async ({ env, fetch, timeoutMs }) => {
  const key = env('ANTHROPIC_API_KEY')
  const models = modelList(env, 'ANTHROPIC')
  if (!key || !models.length) return []
  return models.map((model) => createAnthropicTarget({ apiKey: key, model, timeoutMs, fetch }))
}
