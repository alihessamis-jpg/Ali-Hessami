// OpenRouter — OpenAI-compatible API. Intended for ":free" models. A model id
// without the ":free" suffix is billed, so it is treated as a paid target
// (kill switch + budget apply). Tool support is verified against OpenRouter's
// model list (supported_parameters must include "tools"); models that don't
// support tools are kept for JSON/text jobs only.
import { createOpenAICompatTarget } from './openaiCompat.ts'
import { envBool, modelList, type FactoryCtx, type ProviderFactory } from './common.ts'

interface ORModel {
  id: string
  supported_parameters?: string[]
}

let cache: { at: number; byId: Map<string, ORModel> } | null = null

export function _resetOpenRouterCache() {
  cache = null
}

async function modelInfo(ctx: FactoryCtx, base: string): Promise<Map<string, ORModel> | null> {
  if (cache && Date.now() - cache.at < 3600_000) return cache.byId
  try {
    const res = await ctx.fetch(`${base}/models`, { signal: AbortSignal.timeout(Math.min(8000, ctx.timeoutMs)) })
    if (!res.ok) return null
    const j = (await res.json()) as { data?: ORModel[] }
    cache = { at: Date.now(), byId: new Map((j.data ?? []).map((m) => [m.id, m])) }
    return cache.byId
  } catch (e) {
    ctx.log('openrouter model list failed', String(e))
    return null
  }
}

export const openrouterFactory: ProviderFactory = async (ctx) => {
  const { env, fetch, timeoutMs, log } = ctx
  const key = env('OPENROUTER_API_KEY')
  const models = modelList(env, 'OPENROUTER')
  if (!key || !models.length) {
    if (key || models.length) log('openrouter not configured: OPENROUTER_API_KEY and OPENROUTER_MODEL are both required')
    return []
  }
  const base = (env('OPENROUTER_BASE_URL') || 'https://openrouter.ai/api/v1').replace(/\/$/, '')
  const verify = envBool(env, 'OPENROUTER_VERIFY_TOOLS', true)
  const info = verify ? await modelInfo(ctx, base) : null
  const dataCollection = env('OPENROUTER_DATA_COLLECTION') // "deny" = only endpoints that don't store prompts
  return models.map((model) => {
    const m = info?.get(model)
    let supportsTools = envBool(env, 'OPENROUTER_SUPPORTS_TOOLS', true)
    if (info && !m) log('openrouter model not in model list', model)
    if (m && !(m.supported_parameters ?? []).includes('tools')) {
      log('openrouter model does not support tools; used for JSON/text only', model)
      supportsTools = false
    }
    const jsonOk = m ? (m.supported_parameters ?? []).includes('response_format') : false
    return createOpenAICompatTarget({
      provider: 'openrouter',
      baseUrl: base,
      apiKey: key,
      model,
      tier: model.endsWith(':free') ? 'free' : 'paid',
      timeoutMs,
      fetch,
      supportsTools,
      jsonMode: jsonOk ? 'object' : 'prompt',
      maxTokensField: 'max_tokens',
      streamUsage: true,
      extraBody: dataCollection === 'deny' || dataCollection === 'allow' ? { provider: { data_collection: dataCollection } } : undefined,
    })
  })
}
