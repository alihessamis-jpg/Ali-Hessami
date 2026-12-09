// Nephron AI Multi-Engine — the provider router.
//
//   request ─► eligible targets (mode + privacy + tools) ─► for each target:
//              cooldown? skip · paid? budget check · run generation
//              ├─ success ─► record usage, clear cooldown, return
//              ├─ retryable (5xx / network / timeout) ─► one more try, backoff + jitter
//              ├─ fallback (429 / quota / unavailable / capability) ─► cooldown, next target
//              └─ auth / bad request / config ─► stop, no switching
//
// A retry or fallback ALWAYS restarts the whole generation in a fresh session
// from the same SessionInit (system prompt, history, user turn, tools): no
// provider-specific tool-call state is ever carried across providers. Before a
// restart the client gets the existing `reset` SSE event so partial text from
// the failed attempt is cleared, never appended to.

import { cooldownMs, ProviderError, shouldFallback, shouldRetrySame } from './errorClassifier.ts'
import type { BudgetBlock, BudgetGuard, UsageEvent } from './costControl.ts'
import { HealthStore, targetKey, TRANSIENT_ERROR_KINDS } from './providerHealth.ts'
import { eligibleTargets, type PrivacyPolicy } from './privacyPolicy.ts'
import { anthropicFactory } from './providers/anthropic.ts'
import { envNum, type FactoryCtx, type ProviderFactory } from './providers/common.ts'
import { geminiFactory } from './providers/gemini.ts'
import { groqFactory } from './providers/groq.ts'
import { openaiFactory } from './providers/openai.ts'
import { openrouterFactory } from './providers/openrouter.ts'
import {
  addUsage,
  PROVIDER_LABEL,
  zeroUsage,
  type EnvReader,
  type Mode,
  type OneShotResult,
  type ProviderId,
  type ProviderTarget,
  type SessionInit,
  type ToolCall,
  type ToolResult,
  type Usage,
} from './providerTypes.ts'

// ------------------------------------------------------------------ config
export const DEFAULT_ORDER: ProviderId[] = ['gemini', 'groq', 'openrouter', 'openai']

export interface RouterConfig {
  order: ProviderId[]
  maxAttempts: number
  timeoutMs: number
  totalDeadlineMs: number
  sameProviderRetries: number
  retryBaseMs: number
  /** Transient failures (overload/timeout/network/server) one provider may cause in a
   *  single request before its remaining models are skipped. Keeps a struggling
   *  provider from spending the whole deadline before the next provider is tried. */
  maxFailuresPerProvider?: number
  /** Chat only: a provider that hasn't started answering (first text or tool call) within
   *  this many ms is abandoned for the next one. Stalls after that still use timeoutMs. */
  firstResponseMs?: number
}

export function routerConfigFromEnv(env: EnvReader): RouterConfig {
  const known = new Set<ProviderId>(['gemini', 'groq', 'openrouter', 'openai', 'anthropic'])
  const raw = env('AI_PROVIDER_ORDER')
  const order = raw
    ? ([...new Set(raw.split(',').map((x) => x.trim().toLowerCase()))].filter((x) => known.has(x as ProviderId)) as ProviderId[])
    : DEFAULT_ORDER
  return {
    order,
    maxAttempts: Math.max(1, Math.min(20, envNum(env, 'AI_MAX_PROVIDER_ATTEMPTS', 8))),
    timeoutMs: Math.max(2000, envNum(env, 'AI_PROVIDER_TIMEOUT_MS', 45_000)),
    totalDeadlineMs: Math.max(10_000, envNum(env, 'AI_TOTAL_DEADLINE_MS', 140_000)),
    sameProviderRetries: Math.max(0, Math.min(3, envNum(env, 'AI_SAME_PROVIDER_RETRIES', 1))),
    retryBaseMs: Math.max(0, envNum(env, 'AI_RETRY_BASE_MS', 800)),
    maxFailuresPerProvider: Math.max(1, Math.min(10, envNum(env, 'AI_MAX_FAILURES_PER_PROVIDER', 2))),
    firstResponseMs: Math.max(5000, envNum(env, 'AI_FIRST_RESPONSE_MS', 20_000)),
  }
}

const FACTORIES: Record<ProviderId, ProviderFactory> = {
  gemini: geminiFactory,
  groq: groqFactory,
  openrouter: openrouterFactory,
  openai: openaiFactory,
  anthropic: anthropicFactory,
}

/** All configured targets in AI_PROVIDER_ORDER order (providers without keys/models are absent). */
export async function buildTargets(cfg: RouterConfig, ctx: FactoryCtx, factories: Partial<Record<ProviderId, ProviderFactory>> = FACTORIES): Promise<ProviderTarget[]> {
  const lists = await Promise.all(
    cfg.order.map(async (p) => {
      try {
        return (await factories[p]?.(ctx)) ?? []
      } catch (e) {
        ctx.log(`provider ${p} setup failed`, String(e))
        return []
      }
    }),
  )
  return lists.flat()
}

// ------------------------------------------------------------------ messages (Persian, no internals)
export const FALLBACK_NOTICE_LIMIT = 'محدودیت موقت در سرویس قبلی؛ پاسخ با موتور جایگزین ادامه یافت.'
export const FALLBACK_NOTICE_ERROR = 'اختلال موقت در سرویس قبلی؛ پاسخ با موتور جایگزین ادامه یافت.'

export type FailureCode =
  | 'no_provider'
  | 'patient_no_provider'
  | 'budget_exhausted'
  | 'paid_disabled'
  | 'all_failed'
  | 'auth'
  | 'rejected'

export function failureMessage(code: FailureCode, provider?: ProviderId, mode?: Mode, retryInSec?: number): string {
  const label = provider ? PROVIDER_LABEL[provider] : ''
  switch (code) {
    case 'no_provider':
      return 'هیچ موتور هوش مصنوعی روی سرور پیکربندی نشده است (کلیدها در Supabase → Edge Functions → Secrets).'
    case 'patient_no_provider':
      return 'حالت بیمار فقط با موتوری اجرا می‌شود که در تنظیمات حریم خصوصی برای دادهٔ بیمار تأیید شده باشد (سرویس پولی با قرارداد پردازش داده). در حال حاضر چنین موتوری در دسترس نیست؛ برای حفظ حریم خصوصی، اطلاعات بیمار به هیچ سرویس رایگانی ارسال نشد.'
    case 'budget_exhausted':
      return mode === 'patient'
        ? 'سقف بودجهٔ موتور پولیِ تأییدشده برای حالت بیمار پر شده است؛ درخواست ارسال نشد.'
        : 'موتورهای رایگان الان در دسترس نیستند و سقف بودجهٔ موتور پولی جایگزین هم پر شده است. کمی بعد دوباره امتحان کنید.'
    case 'paid_disabled':
      return mode === 'patient'
        ? 'موتور پولیِ تأییدشده برای حالت بیمار غیرفعال است یا بودجه/قیمت آن تنظیم نشده؛ درخواست ارسال نشد.'
        : 'موتورهای رایگان الان در دسترس نیستند و استفاده از موتور پولی جایگزین غیرفعال است. چند دقیقه بعد دوباره امتحان کنید.'
    case 'all_failed':
      return retryInSec
        ? `همهٔ موتورهای مجاز موقتاً محدود شده‌اند؛ حدود ${Math.ceil(retryInSec).toLocaleString('fa-IR')} ثانیه بعد دوباره بپرسید.`
        : 'همهٔ موتورهای هوش مصنوعی مجاز موقتاً در دسترس نیستند (محدودیت یا اختلال). چند دقیقه بعد دوباره بپرسید.'
    case 'auth':
      return `کلید API موتور ${label} پذیرفته نشد؛ تنظیمات سرور را بررسی کنید.`
    case 'rejected':
      return `درخواست توسط موتور ${label} پذیرفته نشد (خطای پیکربندی یا درخواست). جزئیات در لاگ سرور ثبت شد.`
  }
}

// ------------------------------------------------------------------ deps
export interface RouterDeps {
  targets: ProviderTarget[]
  config: RouterConfig
  policy: PrivacyPolicy
  health: HealthStore
  budget: BudgetGuard
  sleep?: (ms: number) => Promise<void>
  random?: () => number
  now?: () => number
  log?: (msg: string, data?: unknown) => void
}

export interface Attempt {
  provider: ProviderId
  model: string
  outcome: 'success' | 'error' | 'skipped'
  kind?: string
}

export type RouteFailure = {
  ok: false
  code: FailureCode
  message: string
  attempts: Attempt[]
  /** set when EVERY eligible target is cooling down: ms until the first one is usable again */
  retryInMs?: number
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Tool execution that never throws: bad arguments / DB errors go back to the model, never trigger fallback. */
export async function safeExecute(call: ToolCall, run: (name: string, args: Record<string, unknown>) => Promise<unknown>, known: Set<string>): Promise<ToolResult> {
  if (!known.has(call.name)) return { call, output: { error: `unknown tool ${call.name}` }, isError: true }
  if (call.args === null) return { call, output: { error: 'tool arguments were not valid JSON; call the tool again with a JSON object' }, isError: true }
  try {
    return { call, output: await run(call.name, call.args), isError: false }
  } catch (e) {
    return { call, output: { error: `tool failed: ${(e as Error)?.message ?? e}` }, isError: true }
  }
}

// ------------------------------------------------------------------ shared attempt loop
interface LoopCtx<T> {
  mode: Mode
  action: UsageEvent['action']
  needTools: boolean
  ownerId: string | null
  conversationId: string | null
  /** run one attempt; must add consumed tokens to `usage` as it goes (also on failure) */
  attempt: (t: ProviderTarget, signal: AbortSignal, usage: { value: Usage }, isRestart: boolean) => Promise<T>
  onAttemptStart?: (t: ProviderTarget, info: { index: number; fellBack: boolean; notice: string | null }) => void
}

const DEFAULT_MAX_FAILURES_PER_PROVIDER = 2
/** Failures that say "busy or slow right now" rather than "this model's quota is spent". */
const TRANSIENT_KINDS = TRANSIENT_ERROR_KINDS

async function attemptLoop<T>(deps: RouterDeps, c: LoopCtx<T>): Promise<{ ok: true; value: T; target: ProviderTarget; attempts: Attempt[]; fellBack: boolean; usage: Usage; costUsd: number } | RouteFailure> {
  const log = deps.log ?? (() => {})
  const sleep = deps.sleep ?? defaultSleep
  const random = deps.random ?? Math.random
  const now = deps.now ?? Date.now
  const { config: cfg } = deps
  const attempts: Attempt[] = []

  const { eligible, excluded } = eligibleTargets(deps.targets, c.mode, deps.policy, c.needTools)
  if (excluded.length) log('targets excluded', excluded.map((x) => `${targetKey(x.target)}:${x.reason}`))
  if (!eligible.length) {
    const code: FailureCode = c.mode === 'patient' && deps.targets.length ? 'patient_no_provider' : 'no_provider'
    return { ok: false, code, message: failureMessage(code, undefined, c.mode), attempts }
  }
  await deps.health.preload(eligible.map(targetKey))

  const deadline = now() + cfg.totalDeadlineMs
  const overall = new AbortController()
  const timer = setTimeout(() => overall.abort(), cfg.totalDeadlineMs)
  let used = 0
  let lastErr: ProviderError | null = null
  let budgetBlock: BudgetBlock | null = null
  let minCooldown = Infinity
  let started = false
  let previousLimited = false
  // providers whose project-wide quota is spent: their other models are not tried
  const blocked = new Set<ProviderId>()
  // transient failures per provider in this request (see maxFailuresPerProvider)
  const failures = new Map<ProviderId, number>()
  const failureCap = cfg.maxFailuresPerProvider ?? DEFAULT_MAX_FAILURES_PER_PROVIDER

  try {
    for (const [ti, t] of eligible.entries()) {
      const key = targetKey(t)
      if (blocked.has(t.provider)) {
        attempts.push({ provider: t.provider, model: t.model, outcome: 'skipped', kind: 'cooldown' })
        continue
      }
      // when the next target is another model of the same provider, moving on IS the retry
      const nextSameProvider = eligible[ti + 1]?.provider === t.provider
      if (used >= cfg.maxAttempts || now() >= deadline) break
      const left = deps.health.remaining(key)
      if (left > 0) {
        attempts.push({ provider: t.provider, model: t.model, outcome: 'skipped', kind: 'cooldown' })
        minCooldown = Math.min(minCooldown, left)
        previousLimited = true
        continue
      }
      const b = await deps.budget.check(t)
      if (!b.ok) {
        attempts.push({ provider: t.provider, model: t.model, outcome: 'skipped', kind: `budget:${b.reason}` })
        budgetBlock = budgetBlock && ['daily', 'monthly', 'ceiling'].includes(budgetBlock) ? budgetBlock : b.reason
        continue
      }

      for (let tryNo = 0; ; tryNo++) {
        if (used >= cfg.maxAttempts || now() >= deadline) break
        used++
        const fellBack = attempts.some((a) => a.outcome !== 'success')
        c.onAttemptStart?.(t, {
          index: used,
          fellBack,
          notice: fellBack && tryNo === 0 ? (previousLimited ? FALLBACK_NOTICE_LIMIT : FALLBACK_NOTICE_ERROR) : null,
        })
        const usage = { value: zeroUsage() }
        try {
          const value = await c.attempt(t, overall.signal, usage, started)
          started = true
          const costUsd = deps.budget.cost(t, usage.value)
          attempts.push({ provider: t.provider, model: t.model, outcome: 'success' })
          await Promise.all([
            deps.health.success(key),
            deps.budget.record({ ownerId: c.ownerId, conversationId: c.conversationId, action: c.action, mode: c.mode, provider: t.provider, model: t.model, paid: t.tier === 'paid', outcome: 'success', errorKind: null, usage: usage.value, costUsd }),
          ])
          return { ok: true, value, target: t, attempts, fellBack, usage: usage.value, costUsd }
        } catch (raw) {
          started = true
          let e: ProviderError
          if (raw instanceof ProviderError) e = raw
          else if (overall.signal.aborted) e = new ProviderError(t.provider, 'timeout', 0, 'total deadline reached')
          else throw raw // not a provider failure (programming / internal error): never a reason to switch
          lastErr = e
          attempts.push({ provider: t.provider, model: t.model, outcome: 'error', kind: e.kind })
          log('provider attempt failed', { target: key, kind: e.kind, status: e.status, detail: e.detail.slice(0, 300) })
          await deps.budget.record({ ownerId: c.ownerId, conversationId: c.conversationId, action: c.action, mode: c.mode, provider: t.provider, model: t.model, paid: t.tier === 'paid', outcome: 'error', errorKind: e.kind, usage: usage.value, costUsd: deps.budget.cost(t, usage.value) })

          if (TRANSIENT_KINDS.has(e.kind)) failures.set(t.provider, (failures.get(t.provider) ?? 0) + 1)
          // a transient failure soon after another one (this request or an earlier one) → longer cooldown
          const repeated = deps.health.isRepeatFailure(key, e.kind)
          deps.health.noteFailure(key, e.kind)
          const providerCapped = (failures.get(t.provider) ?? 0) >= failureCap

          if (shouldRetrySame(e) && !providerCapped && !(nextSameProvider && shouldFallback(e)) && tryNo < cfg.sameProviderRetries && now() < deadline) {
            const wait = cfg.retryBaseMs * 2 ** tryNo + random() * cfg.retryBaseMs
            await sleep(Math.min(wait, Math.max(0, deadline - now())))
            continue
          }
          if (shouldFallback(e)) {
            if (e.scope === 'provider') {
              // the whole provider is out (e.g. Gemini's project-wide daily quota):
              // cool down all its models and go straight to the next provider
              blocked.add(t.provider)
              const same = eligible.filter((x) => x.provider === t.provider).map(targetKey)
              await Promise.all(same.map((k) => deps.health.cooldown(k, cooldownMs(e), e.kind)))
              log('provider-wide limit — skipping its other models', { provider: t.provider, kind: e.kind, cooldownMin: Math.round(cooldownMs(e) / 60_000) })
            } else {
              if (repeated) log('repeated transient failure — longer cooldown', { target: key, kind: e.kind })
              await deps.health.cooldown(key, cooldownMs(e, repeated), e.kind)
              if (providerCapped && !blocked.has(t.provider)) {
                // this provider is struggling right now: give the next provider the remaining time
                blocked.add(t.provider)
                log('provider failing repeatedly — skipping its other models for this request', { provider: t.provider, failures: failures.get(t.provider) })
              }
            }
            previousLimited = e.kind === 'rate_limit' || e.kind === 'quota'
            break // next target
          }
          // auth / bad_request / config / invalid_tool_call after retry / unknown: stop here
          const code: FailureCode = e.kind === 'auth' ? 'auth' : 'rejected'
          return { ok: false, code, message: failureMessage(code, t.provider, c.mode), attempts }
        }
      }
    }
  } finally {
    clearTimeout(timer)
  }

  if (budgetBlock) {
    // a paid target would have been next, but the kill switch / budget stopped it
    const code: FailureCode = ['daily', 'monthly', 'ceiling'].includes(budgetBlock) ? 'budget_exhausted' : 'paid_disabled'
    log('no provider answered; paid blocked', { budgetBlock, lastError: lastErr?.kind })
    return { ok: false, code, message: failureMessage(code, undefined, c.mode), attempts }
  }
  const allSkipped = attempts.length > 0 && attempts.every((a) => a.outcome === 'skipped' && a.kind === 'cooldown')
  // every target is now cooling down → the caller can wait exactly that long
  const left = eligible.map((t) => deps.health.remaining(targetKey(t)))
  const retryInMs = left.length && left.every((ms) => ms > 0) ? Math.min(...left) : undefined
  return {
    ok: false,
    code: 'all_failed',
    message: failureMessage('all_failed', undefined, c.mode, allSkipped && Number.isFinite(minCooldown) ? minCooldown / 1000 : undefined),
    attempts,
    ...(retryInMs != null ? { retryInMs } : {}),
  }
}

// ------------------------------------------------------------------ chat (streaming + tools)
export interface ChatRequest {
  mode: Mode
  init: SessionInit
  maxToolRounds: number
  runTool: (name: string, args: Record<string, unknown>) => Promise<unknown>
  toolNames: Set<string>
  send: (event: string, data: unknown) => void
  step: (text: string) => void
  ownerId: string | null
  conversationId: string | null
}

export interface ChatSuccess {
  ok: true
  text: string
  stop: '' | 'truncated' | 'refusal'
  usage: Usage
  costUsd: number
  target: ProviderTarget
  attempts: Attempt[]
  fellBack: boolean
}

export const WRAP_UP_NOTE = 'Tool budget reached: answer now from what you have, with citations.'

export async function routeChat(deps: RouterDeps, req: ChatRequest): Promise<ChatSuccess | RouteFailure> {
  const r = await attemptLoop(deps, {
    mode: req.mode,
    action: 'chat',
    needTools: true,
    ownerId: req.ownerId,
    conversationId: req.conversationId,
    onAttemptStart: (t, info) => {
      req.send('provider', {
        provider: t.provider,
        label: PROVIDER_LABEL[t.provider],
        model: t.model,
        attempt: info.index,
        fallback: info.fellBack,
        ...(info.notice ? { notice: info.notice } : {}),
      })
      if (info.fellBack) req.step(`موتور جایگزین: ${PROVIDER_LABEL[t.provider]}`)
    },
    attempt: async (t, overallSignal, usage, isRestart) => {
      // a restart must never append to the failed attempt's partial output
      if (isRestart) req.send('reset', {})
      // per-attempt abort, so a provider that is slow to start can be dropped alone
      const ctrl = new AbortController()
      const onOverallAbort = () => ctrl.abort()
      if (overallSignal.aborted) ctrl.abort()
      else overallSignal.addEventListener('abort', onOverallAbort, { once: true })
      const signal = ctrl.signal
      let responded = false
      let slowStart = false
      const firstMs = deps.config.firstResponseMs
      const firstTimer = firstMs
        ? setTimeout(() => {
            if (responded) return
            slowStart = true
            ctrl.abort()
          }, firstMs)
        : undefined
      try {
        return await runRounds(signal, () => {
          responded = true
        })
      } catch (e) {
        if (slowStart && !overallSignal.aborted) throw new ProviderError(t.provider, 'timeout', 0, `no response within ${firstMs} ms`)
        throw e
      } finally {
        clearTimeout(firstTimer)
        overallSignal.removeEventListener('abort', onOverallAbort)
      }

      async function runRounds(signal: AbortSignal, markResponded: () => void) {
        const session = t.createSession(req.init)
        let wrapUp = false
        for (let round = 0; round < req.maxToolRounds; round++) {
          const out = await session.round((d) => {
            markResponded()
            req.send('delta', { text: d })
          }, signal)
          markResponded()
          usage.value = addUsage(usage.value, out.usage)
          if (out.stop !== 'tool_calls') return { text: out.text, stop: out.stop }
          const cost = deps.budget.cost(t, usage.value)
          if (t.tier === 'paid' && wrapUp && cost >= 2 * deps.budget.perRequestUsd) return { text: '', stop: 'truncated' as const }
          if (t.tier === 'paid' && cost >= deps.budget.perRequestUsd) wrapUp = true
          // text streamed before tool calls is not the answer — tell the client to drop it
          req.send('reset', {})
          const results = await Promise.all(out.toolCalls.map((call) => safeExecute(call, req.runTool, req.toolNames)))
          session.submitToolResults(results, wrapUp || round === req.maxToolRounds - 2 ? WRAP_UP_NOTE : undefined)
        }
        return { text: '', stop: 'truncated' as const }
      }
    },
  })
  if (!r.ok) return r
  return { ok: true, text: r.value.text, stop: r.value.stop as ChatSuccess['stop'], usage: r.usage, costUsd: r.costUsd, target: r.target, attempts: r.attempts, fellBack: r.fellBack }
}

// ------------------------------------------------------------------ one-shot (JSON / text)
export interface OneShotRequest<T> {
  mode: Mode
  action: UsageEvent['action']
  run: (t: ProviderTarget, signal: AbortSignal) => Promise<OneShotResult>
  /** null = unusable output (e.g. invalid JSON) → next provider */
  validate: (text: string) => T | null
  ownerId: string | null
  conversationId: string | null
}

export async function routeOneShot<T>(deps: RouterDeps, req: OneShotRequest<T>) {
  return attemptLoop(deps, {
    mode: req.mode,
    action: req.action,
    needTools: false,
    ownerId: req.ownerId,
    conversationId: req.conversationId,
    attempt: async (t, signal, usage) => {
      const out = await req.run(t, signal)
      usage.value = addUsage(usage.value, out.usage)
      const v = req.validate(out.text)
      if (v === null) throw new ProviderError(t.provider, 'invalid_output', 200, 'output failed validation (invalid JSON or schema)')
      return v
    },
  })
}
