// JSON / text calls for generate-daily-case, on the Nephron AI Multi-Engine
// (supabase/functions/_shared/ai): Gemini → Groq → OpenRouter → OpenAI by
// AI_PROVIDER_ORDER, with the same fallback, cooldown and cost rules as the
// assistant. Daily cases are built from library passages only (no patient
// data), so they route like Study mode.
//
// Public API is unchanged for index.ts: callJson / callText / LlmError / PROVIDER.

import { routedJson, routedText, LlmError } from '../_shared/ai/simpleCalls.ts'
import { anyEngineConfigured, routerDeps } from '../_shared/ai/denoDeps.ts'

export { LlmError }

/** Truthy when at least one AI engine has a key. */
export const PROVIDER: string | null = anyEngineConfigured() ? 'multi-engine' : null

export interface LlmResult<T> {
  value: T
  model: string
  raw: string
}

/**
 * One structured-output call. Throws LlmError when every engine failed;
 * throws SyntaxError when engines answered but none produced valid JSON
 * (index.ts then retries the generation with that feedback).
 */
export async function callJson<T>(
  system: string,
  prompt: string,
  schema: Record<string, unknown>,
  opts: { maxTokens: number; deadline: number; effort?: 'low' | 'medium' | 'high' },
): Promise<LlmResult<T>> {
  const r = await routedJson<T>(await routerDeps('daily-case'), system, prompt, schema, {
    maxTokens: opts.maxTokens,
    deadline: opts.deadline,
    mode: 'study',
    action: 'daily_case',
  })
  console.log('[daily-case] answered by', r.modelLabel)
  return { value: r.value, model: r.modelLabel, raw: '' }
}

/** Plain-text call (case chat). */
export async function callText(system: string, prompt: string, opts: { maxTokens: number; deadline: number }): Promise<string> {
  const r = await routedText(await routerDeps('daily-case'), system, prompt, {
    maxTokens: opts.maxTokens,
    deadline: opts.deadline,
    mode: 'study',
    action: 'daily_case',
  })
  return r.value
}
