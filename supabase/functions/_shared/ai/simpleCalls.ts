// Nephron AI Multi-Engine — single-shot JSON / text calls for functions that
// don't stream or use tools (daily case, chapter suggestions). Same router,
// same fallback / cooldown / budget / privacy rules as the assistant.

import { routeOneShot, type RouterDeps } from './aiRouter.ts'
import type { UsageEvent } from './costControl.ts'
import { PROVIDER_LABEL, type Mode, type OneShotResult, type ProviderId, type ProviderTarget } from './providerTypes.ts'
import { stripJsonFence } from './providers/http.ts'

/** Provider failure after the router gave up. `status` 429 = every engine was rate-limited. */
export class LlmError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message)
  }
}

export interface CallOpts {
  maxTokens: number
  /** epoch ms: the whole call (all providers) must finish by then */
  deadline: number
  mode?: Mode
  action: UsageEvent['action']
  ownerId?: string | null
}

export interface CallResult<T> {
  value: T
  provider: ProviderId
  model: string
  /** e.g. "gemini-3.6-flash" or "groq:openai/gpt-oss-120b" (Gemini kept bare for older rows) */
  modelLabel: string
}

/**
 * Per-attempt timeout: the first (often slow, overloaded) engine may not eat
 * the whole budget — about half of what is left, so a fallback still has time.
 */
export function perCallTimeout(leftMs: number): number {
  if (leftMs <= 40_000) return Math.max(3_000, leftMs - 1_000)
  return Math.round(leftMs * 0.55)
}

function withDeadline(deps: RouterDeps, deadline: number): RouterDeps {
  return { ...deps, config: { ...deps.config, totalDeadlineMs: Math.max(5_000, deadline - Date.now()) } }
}

function label(provider: ProviderId, model: string) {
  return provider === 'gemini' ? model : `${provider}:${model}`
}

async function run<T>(
  deps: RouterDeps,
  opts: CallOpts,
  call: (t: ProviderTarget, signal: AbortSignal, timeoutMs: number) => Promise<OneShotResult>,
  validate: (text: string) => T | null,
): Promise<CallResult<T>> {
  const r = await routeOneShot(withDeadline(deps, opts.deadline), {
    mode: opts.mode ?? 'study',
    action: opts.action,
    run: (t, signal) => call(t, signal, perCallTimeout(opts.deadline - Date.now())),
    validate,
    ownerId: opts.ownerId ?? null,
    conversationId: null,
  })
  if (!r.ok) {
    const errors = r.attempts.filter((a) => a.outcome !== 'success')
    // every engine only produced unusable JSON → let callers treat it like a parse error
    if (errors.length && errors.every((a) => a.kind === 'invalid_output')) throw new SyntaxError('model output was not valid JSON')
    const limited = errors.length > 0 && errors.every((a) => ['rate_limit', 'quota', 'cooldown'].includes(a.kind ?? ''))
    // 504 = "ran out of time / prompt too big somewhere": callers may retry with a smaller prompt
    const slow = errors.some((a) => a.kind === 'timeout' || a.kind === 'too_large')
    throw new LlmError(limited ? 429 : r.code === 'auth' ? 401 : slow ? 504 : 503, r.message, r.code)
  }
  return { value: r.value, provider: r.target.provider, model: r.target.model, modelLabel: label(r.target.provider, r.target.model) }
}

/** Structured JSON (native schema mode where the provider has it), parsed. */
export function routedJson<T>(deps: RouterDeps, system: string, prompt: string, schema: Record<string, unknown>, opts: CallOpts): Promise<CallResult<T>> {
  return run<T>(
    deps,
    opts,
    (t, signal, timeoutMs) => t.generateJson({ system, prompt, schema, maxOutputTokens: opts.maxTokens, timeoutMs }, signal),
    (text) => {
      try {
        const v = JSON.parse(stripJsonFence(text))
        return v && typeof v === 'object' ? (v as T) : null
      } catch {
        return null
      }
    },
  )
}

/** Plain text. `validate` may reject an answer (e.g. JSON the caller extracts itself). */
export function routedText<T = string>(deps: RouterDeps, system: string, prompt: string, opts: CallOpts, validate?: (text: string) => T | null): Promise<CallResult<T>> {
  return run<T>(
    deps,
    opts,
    (t, signal, timeoutMs) => t.generateText({ system: system || undefined, prompt, maxOutputTokens: opts.maxTokens, timeoutMs }, signal),
    validate ?? ((text) => (text.trim() ? (text.trim() as T) : null)),
  )
}

export const engineName = (p: ProviderId) => PROVIDER_LABEL[p]
