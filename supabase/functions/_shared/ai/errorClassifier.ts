// Nephron AI Multi-Engine — normalized provider errors.
//
// Every adapter turns an HTTP failure / network failure / timeout into a
// ProviderError with a `kind`. The router decides what to do from the kind
// alone, so the provider-specific parsing lives only here.

import type { ProviderId } from './providerTypes.ts'
import { msUntilQuotaReset } from './quotaReset.ts'

export type ErrorKind =
  | 'rate_limit' //   429 / RESOURCE_EXHAUSTED per-minute limits
  | 'quota' //        free quota or credit exhausted for a while (daily limit, 402, insufficient_quota)
  | 'server' //       500 / 502 / 503 / 504
  | 'unavailable' //  provider says overloaded / unavailable / region not served
  | 'network' //      fetch threw (DNS, reset, TLS)
  | 'timeout' //      no response / stream stalled within AI_PROVIDER_TIMEOUT_MS
  | 'capability' //   the model can't do what we asked (no tool calling, no JSON mode)
  | 'invalid_tool_call' // provider rejected its own model's malformed tool call (Groq tool_use_failed)
  | 'auth' //         401 / 403 / invalid key
  | 'config' //       model id not found etc.
  | 'bad_request' //  400 malformed request — a programming error on our side
  | 'invalid_output' // 200 but unusable (JSON that fails validation) — try the next provider
  | 'too_large' //    prompt too big for this model / free-tier token limit (413, context length) — next provider, no cooldown
  | 'unknown'

export class ProviderError extends Error {
  constructor(
    public provider: ProviderId,
    public kind: ErrorKind,
    public status: number,
    /** internal detail for server logs only — never sent to the browser */
    public detail: string,
    public retryAfterMs: number | null = null,
    /**
     * 'provider': the limit is shared by every model of this provider (a
     * project-wide daily quota) — trying its other models only burns requests.
     */
    public scope: 'model' | 'provider' = 'model',
  ) {
    super(`${provider} ${kind} (${status})`)
  }
}

/** Errors that move the request to the next provider. */
export const FALLBACK_KINDS = new Set<ErrorKind>(['rate_limit', 'quota', 'server', 'unavailable', 'network', 'timeout', 'capability', 'invalid_output', 'too_large'])
/** Errors worth one more try on the same provider (with backoff) before moving on. */
export const RETRY_SAME_KINDS = new Set<ErrorKind>(['server', 'unavailable', 'network', 'timeout', 'invalid_tool_call'])

export const shouldFallback = (e: ProviderError) => FALLBACK_KINDS.has(e.kind)
export const shouldRetrySame = (e: ProviderError) => RETRY_SAME_KINDS.has(e.kind)

/** Default cooldown per kind when the provider gives no Retry-After. */
/** Cooldown after a repeated transient failure (see HealthStore.isRepeatFailure). */
export const REPEAT_TRANSIENT_COOLDOWN_MS = 10 * 60_000

/**
 * How long to skip a provider/model after an error. `repeated`: it already
 * failed transiently a few minutes ago — a timeout/unavailable streak (e.g.
 * Gemini under load) is then skipped for 10 minutes instead of 30 seconds, so
 * each new question stops waiting ~20 s on it before falling back.
 */
export function cooldownMs(e: ProviderError, repeated = false): number {
  // a daily quota may legitimately be a whole day away
  if (e.retryAfterMs != null && e.retryAfterMs > 0) return Math.min(e.retryAfterMs, e.kind === 'quota' ? 24 * 3600_000 : 6 * 3600_000)
  switch (e.kind) {
    case 'rate_limit':
      return 60_000
    case 'quota':
      return 15 * 60_000
    case 'capability':
      return 3600_000
    case 'server':
    case 'unavailable':
    case 'timeout':
    case 'network':
      return repeated ? REPEAT_TRANSIENT_COOLDOWN_MS : 30_000
    default:
      return 0
  }
}

/** Parses Retry-After (seconds or HTTP date), Google RetryInfo ("39s") and "try again in 20s" text. */
export function parseRetryAfter(headers: Headers | null, body: string, now = Date.now()): number | null {
  const h = headers?.get('retry-after')
  if (h) {
    const n = Number(h)
    if (Number.isFinite(n)) return Math.max(0, n * 1000)
    const t = Date.parse(h)
    if (Number.isFinite(t)) return Math.max(0, t - now)
  }
  const g = body.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/)
  if (g) return Math.round(Number(g[1]) * 1000)
  const m = body.match(/try again in\s+(?:(\d+)m)?\s*(\d+(?:\.\d+)?)\s*s/i)
  if (m) return Math.round((Number(m[1] ?? 0) * 60 + Number(m[2])) * 1000)
  return null
}

/** Classify a non-2xx HTTP response. */
export function classifyHttp(provider: ProviderId, status: number, body: string, headers: Headers | null = null, now = Date.now()): ProviderError {
  const b = body.toLowerCase()
  const retryAfter = parseRetryAfter(headers, body, now)
  const err = (kind: ErrorKind, ra: number | null = null, scope: 'model' | 'provider' = 'model') => new ProviderError(provider, kind, status, body.slice(0, 500), ra, scope)

  // credentials — never a reason to switch providers (it hides misconfiguration)
  if (status === 401 || b.includes('api_key_invalid') || b.includes('api key not valid') || b.includes('invalid api key') || b.includes('incorrect api key'))
    return err('auth')
  if (status === 403) {
    if (b.includes('location is not supported') || b.includes('region')) return err('capability')
    return err('auth')
  }
  if (status === 402) return err('quota', retryAfter) // OpenRouter: out of credits
  if (status === 429) {
    // Gemini says "You exceeded your current quota" for per-minute limits too;
    // its quotaId names the window (…PerMinute… / …PerDay…).
    const perMinute = /per.?minute|\b(rpm|tpm)\b/.test(b)
    const perDay = /per.?day|daily|\b(rpd|tpd)\b/.test(b)
    const daily = perDay || (!perMinute && /insufficient_quota|quota exceeded|exceeded your current quota|billing/.test(b))
    if (!daily) return err('rate_limit', retryAfter)
    if (provider === 'gemini') {
      // A Gemini daily quota belongs to the Google Cloud project: every Gemini
      // model fails the same way until midnight Pacific. Its retryDelay ("39s")
      // is not the real reset, so wait for the reset itself.
      return err('quota', Math.max(retryAfter ?? 0, msUntilQuotaReset(now)), 'provider')
    }
    return err('quota', retryAfter)
  }
  if (status === 408) return err('timeout', retryAfter)
  // a request too big for this model / tier: another provider may take it; small requests still work here
  if (status === 413 || /context_length_exceeded|maximum context length|context window|request too large|reduce the length|too many tokens/.test(b))
    return err('too_large')
  if (status === 503 || status === 529 || b.includes('overloaded') || b.includes('unavailable')) {
    if (status >= 500) return err('unavailable', retryAfter)
  }
  if (status >= 500) return err('server', retryAfter)
  if (status === 404) {
    if (b.includes('no endpoints found') && b.includes('tool')) return err('capability')
    return err('config')
  }
  if (status === 400 || status === 422) {
    if (b.includes('tool_use_failed') || b.includes('failed to call a function')) return err('invalid_tool_call')
    if (/(does not support|not support(ed)?|unsupported).{0,40}(tool|function|response_format|json)/.test(b) || /(tool|function).{0,40}(not supported|unsupported)/.test(b))
      return err('capability')
    if (b.includes('location is not supported')) return err('capability')
    return err('bad_request')
  }
  return err('unknown')
}

/** Classify an exception thrown by fetch / the stream reader. */
export function classifyThrown(provider: ProviderId, e: unknown, timedOut: boolean): ProviderError {
  if (e instanceof ProviderError) return e
  if (timedOut) return new ProviderError(provider, 'timeout', 0, 'timed out')
  const name = (e as { name?: string })?.name ?? ''
  const msg = String((e as { message?: string })?.message ?? e)
  if (name === 'TimeoutError') return new ProviderError(provider, 'timeout', 0, msg)
  if (name === 'AbortError') return new ProviderError(provider, 'timeout', 0, msg)
  if (e instanceof TypeError || /network|fetch|connect|reset|socket|dns|tls|eof/i.test(msg)) return new ProviderError(provider, 'network', 0, msg)
  return new ProviderError(provider, 'unknown', 0, msg)
}
