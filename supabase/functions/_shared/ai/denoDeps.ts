// Deno-only wiring: builds RouterDeps from the function's secrets. Used by the
// functions that call the router without the assistant's own setup. The
// service-role client is used ONLY for ai_provider_health / ai_usage_events.
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import { buildTargets, routerConfigFromEnv, type RouterDeps } from './aiRouter.ts'
import { budgetConfigFromEnv, BudgetGuard, supabaseUsageStore } from './costControl.ts'
import { HealthStore, supabaseHealthBackend } from './providerHealth.ts'
import { privacyPolicyFromEnv } from './privacyPolicy.ts'
import type { EnvReader, FetchLike, ProviderTarget } from './providerTypes.ts'

export const env: EnvReader = (n) => Deno.env.get(n)
export const fetchImpl: FetchLike = (u, i) => fetch(u, i)

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const admin = SUPABASE_URL && SERVICE_ROLE_KEY ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } }) : null

export function makeLog(tag: string) {
  return (msg: string, data?: unknown) => console.log(`[${tag}] ${msg}`, data === undefined ? '' : JSON.stringify(data))
}

const CONFIG = routerConfigFromEnv(env)
let cache: { at: number; targets: ProviderTarget[] } | null = null

/** True when at least one engine has a key (cheap check, no network). */
export function anyEngineConfigured(): boolean {
  return ['GEMINI_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY'].some((k) => !!env(k))
}

export async function routerDeps(tag: string): Promise<RouterDeps> {
  const log = makeLog(tag)
  if (!cache || Date.now() - cache.at > 10 * 60_000) {
    const targets = await buildTargets(CONFIG, { env, fetch: fetchImpl, timeoutMs: CONFIG.timeoutMs, log })
    cache = { at: Date.now(), targets }
    log('targets', targets.map((t) => `${t.provider}/${t.model}`))
  }
  return {
    targets: cache.targets,
    config: CONFIG,
    policy: privacyPolicyFromEnv(env),
    health: new HealthStore(admin ? supabaseHealthBackend(admin) : null, Date.now, log),
    budget: new BudgetGuard(budgetConfigFromEnv(env), admin ? supabaseUsageStore(admin) : null, log),
    log,
  }
}
