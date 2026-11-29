// Google Gemini (generativelanguage v1beta) — the free-tier primary provider.
//
// Models: GEMINI_MODEL, then GEMINI_FALLBACK_MODELS (comma list) or — when that
// is unset — up to 3 other Flash text models this key can use, read from
// Google's model list (the behaviour the assistant already had). Each model is
// its own router target, so a per-model free-tier 429 moves to the next model
// and then to the next provider. The model that last answered on this warm
// instance is tried first.

import { classifyHttp, ProviderError } from '../errorClassifier.ts'
import { toGeminiTools } from '../toolDefinitions.ts'
import { ONE_SHOT_MIN_TIMEOUT_MS, type ChatSession, type FetchLike, type JsonRequest, type OneShotResult, type ProviderTarget, type RoundResult, type SessionInit, type TextRequest, type Tier, type ToolCall, type ToolResult } from '../providerTypes.ts'
import { post, postForJson, readSse, stripJsonFence, type HttpOpts } from './http.ts'
import { envBool, type FactoryCtx, type ProviderFactory } from './common.ts'

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta'
/** Kept only for backward compatibility with deployments that never set GEMINI_MODEL. Prefer setting GEMINI_MODEL. */
export const LEGACY_DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash'

/** One Gemini content part; kept verbatim (thought signatures must go back unchanged). */
export interface GeminiPart {
  text?: string
  thought?: boolean
  thoughtSignature?: string
  functionCall?: { id?: string; name: string; args?: Record<string, unknown> }
  functionResponse?: unknown
  inlineData?: { mimeType: string; data: string }
  [key: string]: unknown
}
interface GeminiContent {
  role: 'user' | 'model'
  parts: GeminiPart[]
}
interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[]
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number }
  error?: { code?: number; message?: string; status?: string }
}

const BLOCKED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'])

let modelsCache: string[] | null = null
let lastGoodModel: string | null = null
export function _resetGeminiCache() {
  modelsCache = null
  lastGoodModel = null
}
export function noteGeminiSuccess(model: string) {
  lastGoodModel = model
}

/** GEMINI_MODEL + fallbacks (env list, or auto-discovered Flash models), last good model first. */
export async function geminiModels(ctx: Pick<FactoryCtx, 'env' | 'fetch' | 'log'>): Promise<string[]> {
  if (!modelsCache) {
    const { env } = ctx
    const primary = env('GEMINI_MODEL') || LEGACY_DEFAULT_GEMINI_MODEL
    const list = [primary]
    const fb = env('GEMINI_FALLBACK_MODELS')
    if (fb) list.push(...fb.split(',').map((x) => x.trim()).filter(Boolean))
    else if (envBool(env, 'GEMINI_DISCOVER_MODELS', true)) {
      try {
        const res = await ctx.fetch(`${GEMINI_BASE}/models?pageSize=200`, {
          headers: { 'x-goog-api-key': env('GEMINI_API_KEY') ?? '' },
          signal: AbortSignal.timeout(8000),
        })
        if (res.ok) {
          const j = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }
          const ver = (n: string) => Number(n.match(/gemini-(\d+(?:\.\d+)?)/)?.[1] ?? 0)
          const names = (j.models ?? [])
            .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
            .map((m) => String(m.name).replace(/^models\//, ''))
            .filter((n) => /^gemini-[\d.]+-flash/.test(n) && !/(image|tts|audio|live|thinking-exp|embedding)/.test(n))
            .filter((n) => n !== primary)
            .sort((a, b) => Number(a.includes('lite')) - Number(b.includes('lite')) || ver(b) - ver(a))
          list.push(...names.slice(0, 3))
        }
      } catch (e) {
        ctx.log('gemini model list failed', String(e))
      }
    }
    modelsCache = [...new Set(list)]
    ctx.log('gemini models', modelsCache)
  }
  const list = modelsCache
  return lastGoodModel && list.includes(lastGoodModel) ? [lastGoodModel, ...list.filter((m) => m !== lastGoodModel)] : list
}

export interface GeminiConfig {
  apiKey: string
  model: string
  tier: Tier
  timeoutMs: number
  fetch: FetchLike
}

export function createGeminiTarget(cfg: GeminiConfig): ProviderTarget {
  const headers = { 'x-goog-api-key': cfg.apiKey }
  const http = (signal: AbortSignal): HttpOpts => ({ provider: 'gemini', fetch: cfg.fetch, timeoutMs: cfg.timeoutMs, signal })
  const usageOf = (u: GeminiResponse['usageMetadata']) => ({
    input: u?.promptTokenCount ?? 0,
    output: (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0),
    cacheRead: u?.cachedContentTokenCount ?? 0,
  })
  const textOf = (j: GeminiResponse) =>
    (j.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')

  async function oneShot(body: Record<string, unknown>, req: { system?: string; timeoutMs?: number }, signal: AbortSignal): Promise<OneShotResult> {
    const o = { ...http(signal), timeoutMs: req.timeoutMs ?? Math.max(cfg.timeoutMs, ONE_SHOT_MIN_TIMEOUT_MS) }
    const full = req.system ? { systemInstruction: { parts: [{ text: req.system }] }, ...body } : body
    const j = await postForJson<GeminiResponse>(o, `${GEMINI_BASE}/models/${cfg.model}:generateContent`, headers, full)
    if (j.error) throw classifyHttp('gemini', j.error.code ?? 500, JSON.stringify(j.error))
    noteGeminiSuccess(cfg.model)
    return { text: textOf(j), usage: usageOf(j.usageMetadata) }
  }

  return {
    provider: 'gemini',
    model: cfg.model,
    tier: cfg.tier,
    supportsTools: true,
    jsonMode: 'schema',

    createSession(init: SessionInit): ChatSession {
      const contents: GeminiContent[] = [
        ...init.history.map((h): GeminiContent => ({ role: h.role === 'assistant' ? 'model' : 'user', parts: [{ text: h.text }] })),
        { role: 'user', parts: [{ text: init.userTurn }] },
      ]
      let lastParts: GeminiPart[] = []
      return {
        async round(onDelta, signal): Promise<RoundResult> {
          const o = http(signal)
          const { res, ctrl } = await post(o, `${GEMINI_BASE}/models/${cfg.model}:streamGenerateContent?alt=sse`, headers, {
            systemInstruction: { parts: [{ text: init.system }] },
            contents,
            ...(init.tools.length ? { tools: toGeminiTools(init.tools) } : {}),
            generationConfig: { maxOutputTokens: init.maxOutputTokens },
          })
          const parts: GeminiPart[] = []
          const calls: ToolCall[] = []
          let text = ''
          let finish = ''
          let usage = { input: 0, output: 0, cacheRead: 0 }
          await readSse(o, res, ctrl, (raw) => {
            let j: GeminiResponse
            try {
              j = JSON.parse(raw)
            } catch {
              return
            }
            if (j.error) throw classifyHttp('gemini', j.error.code ?? 500, JSON.stringify(j.error))
            const cand = j.candidates?.[0]
            for (const p of cand?.content?.parts ?? []) {
              parts.push(p)
              if (p.functionCall) {
                const a = p.functionCall.args
                calls.push({
                  id: p.functionCall.id ?? `fc_${calls.length}`,
                  name: p.functionCall.name,
                  args: a && typeof a === 'object' && !Array.isArray(a) ? a : a == null ? {} : null,
                })
              } else if (typeof p.text === 'string' && !p.thought) {
                text += p.text
                onDelta(p.text)
              }
            }
            if (cand?.finishReason) finish = cand.finishReason
            if (j.usageMetadata) usage = usageOf(j.usageMetadata)
          })
          if (finish === 'MALFORMED_FUNCTION_CALL') throw new ProviderError('gemini', 'invalid_tool_call', 200, 'MALFORMED_FUNCTION_CALL')
          noteGeminiSuccess(cfg.model)
          lastParts = parts
          if (BLOCKED.has(finish)) return { text, toolCalls: [], stop: 'refusal', usage }
          if (calls.length) return { text, toolCalls: calls, stop: 'tool_calls', usage }
          return { text, toolCalls: [], stop: finish === 'MAX_TOKENS' ? 'truncated' : '', usage }
        },
        submitToolResults(results: ToolResult[], note?: string) {
          contents.push({ role: 'model', parts: lastParts }) // verbatim, incl. thought signatures
          const responses: GeminiPart[] = results.map((r) => ({
            functionResponse: { ...(r.call.id.startsWith('fc_') ? {} : { id: r.call.id }), name: r.call.name, response: { result: r.output } },
          }))
          if (note) responses.push({ text: note })
          contents.push({ role: 'user', parts: responses })
        },
      }
    },

    async generateJson(req: JsonRequest, signal: AbortSignal): Promise<OneShotResult> {
      const r = await oneShot(
        {
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: req.schema, maxOutputTokens: req.maxOutputTokens },
        },
        req,
        signal,
      )
      return { ...r, text: stripJsonFence(r.text) }
    },

    generateText(req: TextRequest, signal: AbortSignal): Promise<OneShotResult> {
      return oneShot({ contents: [{ role: 'user', parts: [{ text: req.prompt }] }], generationConfig: { maxOutputTokens: req.maxOutputTokens } }, req, signal)
    },
  }
}

export const geminiFactory: ProviderFactory = async (ctx) => {
  const key = ctx.env('GEMINI_API_KEY')
  if (!key) return []
  const tier: Tier = ctx.env('GEMINI_TIER') === 'paid' ? 'paid' : 'free'
  const models = await geminiModels(ctx)
  return models.map((model) => createGeminiTarget({ apiKey: key, model, tier, timeoutMs: ctx.timeoutMs, fetch: ctx.fetch }))
}
