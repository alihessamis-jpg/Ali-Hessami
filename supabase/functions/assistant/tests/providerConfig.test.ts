import { beforeEach, describe, expect, it } from 'vitest'
import { buildTargets, routerConfigFromEnv } from '../../_shared/ai/aiRouter.ts'
import { _resetGeminiCache } from '../../_shared/ai/providers/gemini.ts'
import { _resetOpenRouterCache } from '../../_shared/ai/providers/openrouter.ts'
import { jsonRes, mockFetch } from './helpers.ts'

beforeEach(() => {
  _resetGeminiCache()
  _resetOpenRouterCache()
})

const build = (vars: Record<string, string>, fetchRoutes: Parameters<typeof mockFetch>[0] = {}) => {
  const env = (n: string) => vars[n]
  const m = mockFetch(fetchRoutes)
  const logs: string[] = []
  return buildTargets(routerConfigFromEnv(env), { env, fetch: m.fetch, timeoutMs: 1000, log: (s) => logs.push(s) }).then((t) => ({ targets: t, logs }))
}

describe('provider configuration', () => {
  it('builds targets in AI_PROVIDER_ORDER from server-side env only; providers without key+model are skipped', async () => {
    const { targets, logs } = await build({
      GEMINI_API_KEY: 'g', GEMINI_MODEL: 'gem-a', GEMINI_FALLBACK_MODELS: 'gem-b',
      GROQ_API_KEY: 'k', // no GROQ_MODEL → skipped, never a hardcoded default
      OPENAI_API_KEY: 'o', OPENAI_MODEL: 'oa-model',
      ANTHROPIC_API_KEY: 'a', ANTHROPIC_MODEL: 'claude-x', // not in the default order → unused
    })
    expect(targets.map((t) => `${t.provider}/${t.model}/${t.tier}`)).toEqual(['gemini/gem-a/free', 'gemini/gem-b/free', 'openai/oa-model/paid'])
    expect(logs.some((l) => l.includes('groq not configured'))).toBe(true)
  })

  it('Anthropic is used only when explicitly listed', async () => {
    const { targets } = await build({ AI_PROVIDER_ORDER: 'gemini,anthropic', ANTHROPIC_API_KEY: 'a', ANTHROPIC_MODEL: 'claude-x' })
    expect(targets.map((t) => t.provider)).toEqual(['anthropic'])
    expect(targets[0].tier).toBe('paid')
  })

  it('OpenRouter: tool support is verified from the model list; ":free" = free tier, otherwise paid', async () => {
    const { targets } = await build(
      { AI_PROVIDER_ORDER: 'openrouter', OPENROUTER_API_KEY: 'r', OPENROUTER_MODEL: 'a/tools:free', OPENROUTER_FALLBACK_MODELS: 'b/notools:free,c/paid-model' },
      {
        'openrouter.ai/api/v1/models': [
          jsonRes(200, {
            data: [
              { id: 'a/tools:free', supported_parameters: ['tools', 'response_format'] },
              { id: 'b/notools:free', supported_parameters: ['temperature'] },
              { id: 'c/paid-model', supported_parameters: ['tools'] },
            ],
          }),
        ],
      },
    )
    expect(targets.map((t) => [t.model, t.tier, t.supportsTools, t.jsonMode])).toEqual([
      ['a/tools:free', 'free', true, 'object'],
      ['b/notools:free', 'free', false, 'prompt'],
      ['c/paid-model', 'paid', true, 'prompt'],
    ])
  })

  it('Gemini keeps the legacy default model when GEMINI_MODEL is unset (backward compatible)', async () => {
    const { targets } = await build({ GEMINI_API_KEY: 'g', GEMINI_DISCOVER_MODELS: 'false' })
    expect(targets.map((t) => t.model)).toEqual(['gemini-3.8-flash'])
  })
})
