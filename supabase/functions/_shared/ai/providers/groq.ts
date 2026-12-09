// Groq — OpenAI-compatible API, free tier. Models come only from GROQ_MODEL /
// GROQ_FALLBACK_MODELS (no hardcoded ids). Pick models Groq documents as
// supporting tool use; set GROQ_SUPPORTS_TOOLS=false for one that doesn't.
import { createOpenAICompatTarget } from './openaiCompat.ts'
import { envBool, envNum, modelList, type ProviderFactory } from './common.ts'

export const groqFactory: ProviderFactory = async ({ env, fetch, timeoutMs, log }) => {
  const key = env('GROQ_API_KEY')
  const models = modelList(env, 'GROQ')
  if (!key || !models.length) {
    if (key || models.length) log('groq not configured: GROQ_API_KEY and GROQ_MODEL are both required')
    return []
  }
  // 0 = no limit (paid / Dev tier)
  const maxInput = envNum(env, 'GROQ_MAX_INPUT_TOKENS', env('GROQ_TIER') === 'paid' ? 0 : 6500)
  const jsonMode = (env('GROQ_JSON_MODE') as 'schema' | 'object' | 'prompt' | undefined) ?? 'object'
  return models.map((model) =>
    createOpenAICompatTarget({
      provider: 'groq',
      baseUrl: env('GROQ_BASE_URL') || 'https://api.groq.com/openai/v1',
      apiKey: key,
      model,
      tier: env('GROQ_TIER') === 'paid' ? 'paid' : 'free',
      timeoutMs,
      fetch,
      supportsTools: envBool(env, 'GROQ_SUPPORTS_TOOLS', true),
      jsonMode: ['schema', 'object', 'prompt'].includes(jsonMode) ? jsonMode : 'object',
      maxTokensField: 'max_tokens',
      streamUsage: false, // Groq reports usage in x_groq.usage on the last chunk
      // free tier: a request over the model's tokens-per-minute limit (8000 for
      // gpt-oss) fails with 413 — keep a margin for the estimate's error
      maxInputTokens: maxInput > 0 ? maxInput : undefined,
    }),
  )
}
