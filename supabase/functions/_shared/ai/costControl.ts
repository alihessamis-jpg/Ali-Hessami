// Nephron AI Multi-Engine — usage tracking and paid-spend guard.
//
// Free-first, paid only when necessary. A paid target (OpenAI, a non-":free"
// OpenRouter model, Gemini/Groq marked GEMINI_TIER/GROQ_TIER=paid, optional
// Anthropic) is called only when ALL of these hold:
//   1. AI_ALLOW_PAID_FALLBACK=true                (kill switch; unset = off)
//   2. a price is configured for it               (AI_PRICE_<PROVIDER>_INPUT_PER_MTOK / _OUTPUT_PER_MTOK)
//   3. AI_DAILY_PAID_BUDGET_USD is set            (no daily limit = no paid calls)
//   4. spend recorded in ai_usage_events + the per-request reserve stays within
//      the daily limit, AI_MONTHLY_PAID_BUDGET_USD and AI_PAID_HARD_CEILING_USD
//   5. the usage store is reachable (fail closed)
// During a paid generation the running cost is checked after every round
// against AI_PAID_MAX_COST_PER_REQUEST_USD.

import type { EnvReader, Mode, ProviderId, ProviderTarget, Usage } from './providerTypes.ts'
import { envBool, envNum } from './providers/common.ts'

export interface UsageEvent {
  ownerId: string | null
  conversationId: string | null
  action: 'chat' | 'flashcards' | 'translate' | 'transcribe' | 'daily_case' | 'suggest'
  mode: Mode
  provider: ProviderId
  model: string
  paid: boolean
  outcome: 'success' | 'error'
  errorKind: string | null
  usage: Usage
  costUsd: number
}

export interface SpendSummary {
  day: number
  month: number
  total: number
}

export interface UsageStore {
  spend(): Promise<SpendSummary>
  record(e: UsageEvent): Promise<void>
}

export interface Price {
  inPerMtok: number
  outPerMtok: number
}

export interface BudgetConfig {
  allowPaid: boolean
  dailyUsd: number | null
  monthlyUsd: number | null
  ceilingUsd: number | null
  perRequestUsd: number
  prices: Partial<Record<ProviderId, Price>>
  /** per-model override: AI_PRICE_MODEL_<model id, non-alnum → _>_INPUT_PER_MTOK */
  modelPrices: Record<string, Price>
}

export function budgetConfigFromEnv(env: EnvReader): BudgetConfig {
  const num = (n: string) => {
    const v = env(n)
    if (v === undefined || v.trim() === '') return null
    const x = Number(v)
    return Number.isFinite(x) && x >= 0 ? x : null
  }
  const prices: BudgetConfig['prices'] = {}
  for (const p of ['gemini', 'groq', 'openrouter', 'openai', 'anthropic'] as ProviderId[]) {
    const i = num(`AI_PRICE_${p.toUpperCase()}_INPUT_PER_MTOK`)
    const o = num(`AI_PRICE_${p.toUpperCase()}_OUTPUT_PER_MTOK`)
    if (i != null && o != null) prices[p] = { inPerMtok: i, outPerMtok: o }
  }
  return {
    allowPaid: envBool(env, 'AI_ALLOW_PAID_FALLBACK', false),
    dailyUsd: num('AI_DAILY_PAID_BUDGET_USD'),
    monthlyUsd: num('AI_MONTHLY_PAID_BUDGET_USD'),
    ceilingUsd: num('AI_PAID_HARD_CEILING_USD'),
    perRequestUsd: envNum(env, 'AI_PAID_MAX_COST_PER_REQUEST_USD', 0.05),
    prices,
    modelPrices: {},
  }
}

export type BudgetBlock = 'disabled' | 'no_price' | 'no_limit' | 'daily' | 'monthly' | 'ceiling' | 'store_unavailable'

export class BudgetGuard {
  constructor(
    private cfg: BudgetConfig,
    private store: UsageStore | null,
    private log: (msg: string, data?: unknown) => void = () => {},
  ) {}

  price(t: Pick<ProviderTarget, 'provider' | 'model'>): Price | null {
    return this.cfg.modelPrices[t.model] ?? this.cfg.prices[t.provider] ?? null
  }

  /** Estimated USD for a usage; free targets cost 0 unless a price is configured. */
  cost(t: Pick<ProviderTarget, 'provider' | 'model' | 'tier'>, u: Usage): number {
    const p = this.price(t)
    if (!p) return 0
    return (u.input * p.inPerMtok + u.output * p.outPerMtok) / 1_000_000
  }

  get perRequestUsd() {
    return this.cfg.perRequestUsd
  }

  /** May this paid target be called now? Free targets always pass. */
  async check(t: Pick<ProviderTarget, 'provider' | 'model' | 'tier'>): Promise<{ ok: true } | { ok: false; reason: BudgetBlock }> {
    if (t.tier !== 'paid') return { ok: true }
    if (!this.cfg.allowPaid) return { ok: false, reason: 'disabled' }
    if (!this.price(t)) return { ok: false, reason: 'no_price' }
    if (this.cfg.dailyUsd == null) return { ok: false, reason: 'no_limit' }
    if (!this.store) return { ok: false, reason: 'store_unavailable' }
    let s: SpendSummary
    try {
      s = await this.store.spend()
    } catch (e) {
      this.log('spend lookup failed — paid providers blocked', String(e))
      return { ok: false, reason: 'store_unavailable' }
    }
    const reserve = this.cfg.perRequestUsd
    if (s.day + reserve > this.cfg.dailyUsd) return { ok: false, reason: 'daily' }
    if (this.cfg.monthlyUsd != null && s.month + reserve > this.cfg.monthlyUsd) return { ok: false, reason: 'monthly' }
    if (this.cfg.ceilingUsd != null && s.total + reserve > this.cfg.ceilingUsd) return { ok: false, reason: 'ceiling' }
    return { ok: true }
  }

  async record(e: UsageEvent): Promise<void> {
    if (!this.store) return
    try {
      await this.store.record(e)
    } catch (err) {
      this.log('usage record failed', String(err))
    }
  }
}

/** Store over public.ai_usage_events / ai_paid_spend() with a service-role client. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function supabaseUsageStore(admin: any): UsageStore {
  return {
    async spend() {
      const { data, error } = await admin.rpc('ai_paid_spend')
      if (error) throw new Error(error.message)
      const r = Array.isArray(data) ? data[0] : data
      return { day: Number(r?.day_usd ?? 0), month: Number(r?.month_usd ?? 0), total: Number(r?.total_usd ?? 0) }
    },
    async record(e) {
      const { error } = await admin.from('ai_usage_events').insert({
        owner_id: e.ownerId,
        conversation_id: e.conversationId,
        action: e.action,
        mode: e.mode,
        provider: e.provider,
        model: e.model,
        paid: e.paid,
        outcome: e.outcome,
        error_kind: e.errorKind,
        input_tokens: e.usage.input,
        output_tokens: e.usage.output,
        cached_tokens: e.usage.cacheRead,
        est_cost_usd: e.costUsd,
      })
      if (error) throw new Error(error.message)
    },
  }
}
