// OpenAI — paid fallback. Only used when AI_ALLOW_PAID_FALLBACK=true, prices
// are configured and the budget allows it (see costControl.ts).
import { createOpenAICompatTarget } from './openaiCompat.ts'
import { envBool, modelList, type ProviderFactory } from './common.ts'

export const openaiFactory: ProviderFactory = async ({ env, fetch, timeoutMs, log }) => {
  const key = env('OPENAI_API_KEY')
  const models = modelList(env, 'OPENAI')
  if (!key || !models.length) {
    if (key || models.length) log('openai not configured: OPENAI_API_KEY and OPENAI_MODEL are both required')
    return []
  }
  return models.map((model) =>
    createOpenAICompatTarget({
      provider: 'openai',
      baseUrl: env('OPENAI_BASE_URL') || 'https://api.openai.com/v1',
      apiKey: key,
      model,
      tier: 'paid',
      timeoutMs,
      fetch,
      supportsTools: envBool(env, 'OPENAI_SUPPORTS_TOOLS', true),
      jsonMode: 'schema',
      maxTokensField: 'max_completion_tokens',
      streamUsage: true,
    }),
  )
}
