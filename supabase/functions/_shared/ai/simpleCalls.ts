// Nephron AI Multi-Engine — single-shot JSON / text calls for functions that
// don't stream or use tools (daily case, chapter suggestions). Same router,
// same fallback / cooldown / budget / privacy rules as the assistant.

import { routeOneShot, type Attempt, type RouterDeps } from './aiRouter.ts'
import type { UsageEvent } from './costControl.ts'
import { ProviderError } from './errorClassifier.ts'
import { PROVIDER_LABEL, type Mode, type OneShotResult, type ProviderId, type ProviderTarget } from './providerTypes.ts'
import { stripJsonFence } from './providers/http.ts'
import { estimateTokens } from './tokenEstimate.ts'

/** Provider failure after the router gave up. `status` 429 = every engine was rate-limited. */
export class LlmError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public extra: {
      attempts?: Attempt[]
      /** epoch ms when the first engine is usable again (only when ALL are cooling down) */
      retryAt?: number
      /** a daily quota (not a per-minute limit) is among the reasons */
      quota?: boolean
    } = {},
  ) {
    super(message)
  }
}

/** What one engine is sent: lets a caller shrink the prompt for small-context / low-TPM engines. */
export interface JsonPlan<M = undefined> {
  system: string
  prompt: string
  schema: Record<string, unknown>
  maxTokens: number
  /** see JsonRequest.schemaHint */
  schemaHint?: string
  /** returned with the answer, so the caller knows which variant was answered */
  meta: M
}
/** null = this engine cannot take this request at all: skip it without sending (counts as too_large). */
export type JsonPlanner<M> = (t: ProviderTarget) => JsonPlan<M> | null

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

/** One summary line per engine attempt: provider, model, input tokens, outcome / error code. */
function logAttempt(deps: RouterDeps, t: ProviderTarget, estIn: number, maxOut: number, outcome: string) {
  ;(deps.log ?? (() => {}))(`attempt provider=${t.provider} model=${t.model} in≈${estIn} max_out=${maxOut} → ${outcome}`)
}

/** Runs one engine call with the before/after log lines. */
async function logged(deps: RouterDeps, t: ProviderTarget, estIn: number, maxOut: number, call: () => Promise<OneShotResult>): Promise<OneShotResult> {
  ;(deps.log ?? (() => {}))(`sending provider=${t.provider} model=${t.model} est_input_tokens=${estIn} max_out=${maxOut}`)
  try {
    const r = await call()
    logAttempt(deps, t, estIn, maxOut, `ok in=${r.usage.input ?? '?'} out=${r.usage.output ?? '?'}`)
    return r
  } catch (e) {
    const code = e instanceof ProviderError ? `error ${e.status || '-'} ${e.kind}${e.scope === 'provider' ? ' (provider-wide)' : ''}` : `error ${(e as Error)?.name ?? 'unknown'}`
    logAttempt(deps, t, estIn, maxOut, code)
    throw e
  }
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
    // skipped targets (cooldown / budget) never produce a line in logged(): note them here
    for (const a of r.attempts.filter((x) => x.outcome === 'skipped')) (deps.log ?? (() => {}))(`attempt provider=${a.provider} model=${a.model} in≈0 → skipped ${a.kind}`)
    // every engine only produced unusable JSON → let callers treat it like a parse error
    if (errors.length && errors.every((a) => a.kind === 'invalid_output')) throw new SyntaxError('model output was not valid JSON')
    const limited = errors.length > 0 && errors.every((a) => ['rate_limit', 'quota', 'cooldown'].includes(a.kind ?? ''))
    // 504 = "ran out of time / prompt too big somewhere": callers may retry with a smaller prompt
    const slow = errors.some((a) => a.kind === 'timeout' || a.kind === 'too_large')
    const now = deps.now ?? Date.now
    throw new LlmError(limited ? 429 : r.code === 'auth' ? 401 : slow ? 504 : 503, r.message, r.code, {
      attempts: r.attempts,
      retryAt: r.retryInMs != null ? now() + r.retryInMs : undefined,
      quota: errors.some((a) => a.kind === 'quota'),
    })
  }
  return { value: r.value, provider: r.target.provider, model: r.target.model, modelLabel: label(r.target.provider, r.target.model) }
}

function parseObject<T>(text: string): T | null {
  try {
    const v = JSON.parse(stripJsonFence(text))
    return v && typeof v === 'object' ? (v as T) : null
  } catch {
    return null
  }
}

/** Input tokens a JSON request will cost on this target (the schema is prompt text unless the target has native schema mode). */
export function estimateJsonInput(t: Pick<ProviderTarget, 'jsonMode'>, p: Pick<JsonPlan<unknown>, 'system' | 'prompt' | 'schema' | 'schemaHint'>): number {
  const schemaText = t.jsonMode === 'schema' ? '' : (p.schemaHint ?? JSON.stringify(p.schema))
  return estimateTokens(p.system, p.prompt, schemaText)
}

/** Structured JSON (native schema mode where the provider has it), parsed. */
export function routedJson<T>(deps: RouterDeps, system: string, prompt: string, schema: Record<string, unknown>, opts: CallOpts): Promise<CallResult<T>> {
  return routedJsonPlan<T, undefined>(deps, () => ({ system, prompt, schema, maxTokens: opts.maxTokens, meta: undefined }), opts).then((r) => ({ value: r.value, provider: r.provider, model: r.model, modelLabel: r.modelLabel }))
}

/**
 * Structured JSON where the request is built per engine: `plan(target)` may
 * send a leaner prompt (or refuse) for an engine with a small token budget.
 * The answer carries the `meta` of the plan that was answered.
 */
export function routedJsonPlan<T, M>(deps: RouterDeps, plan: JsonPlanner<M>, opts: CallOpts): Promise<CallResult<T> & { meta: M }> {
  const used = new Map<string, M>()
  return run<T>(
    deps,
    opts,
    async (t, signal, timeoutMs) => {
      const p = plan(t)
      if (!p) {
        logAttempt(deps, t, 0, 0, 'skipped too_large (no plan fits this engine)')
        throw new ProviderError(t.provider, 'too_large', 0, 'request does not fit this engine (planned skip)')
      }
      used.set(`${t.provider}/${t.model}`, p.meta)
      const est = estimateJsonInput(t, p)
      return logged(deps, t, est, p.maxTokens, () =>
        t.generateJson({ system: p.system, prompt: p.prompt, schema: p.schema, schemaHint: p.schemaHint, maxOutputTokens: p.maxTokens, timeoutMs }, signal),
      )
    },
    parseObject<T>,
  ).then((r) => ({ ...r, meta: used.get(`${r.provider}/${r.model}`) as M }))
}

/** Plain text. `validate` may reject an answer (e.g. JSON the caller extracts itself). */
export function routedText<T = string>(deps: RouterDeps, system: string, prompt: string, opts: CallOpts, validate?: (text: string) => T | null): Promise<CallResult<T>> {
  return run<T>(
    deps,
    opts,
    (t, signal, timeoutMs) =>
      logged(deps, t, estimateTokens(system, prompt), opts.maxTokens, () => t.generateText({ system: system || undefined, prompt, maxOutputTokens: opts.maxTokens, timeoutMs }, signal)),
    validate ?? ((text) => (text.trim() ? (text.trim() as T) : null)),
  )
}

export const engineName = (p: ProviderId) => PROVIDER_LABEL[p]
