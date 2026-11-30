// Small env helpers shared by the provider factories.
import type { EnvReader, FetchLike, ProviderTarget } from '../providerTypes.ts'

/** <P>_MODEL followed by the comma list <P>_FALLBACK_MODELS (deduplicated). */
export function modelList(env: EnvReader, prefix: string): string[] {
  const list = [env(`${prefix}_MODEL`), ...(env(`${prefix}_FALLBACK_MODELS`) ?? '').split(',')]
    .map((x) => (x ?? '').trim())
    .filter(Boolean)
  return [...new Set(list)]
}

export function envBool(env: EnvReader, name: string, dflt: boolean): boolean {
  const v = env(name)?.trim().toLowerCase()
  if (v === undefined || v === '') return dflt
  return v === 'true' || v === '1' || v === 'yes' || v === 'on'
}

export function envNum(env: EnvReader, name: string, dflt: number): number {
  const v = env(name)
  if (v === undefined || v.trim() === '') return dflt
  const n = Number(v)
  return Number.isFinite(n) ? n : dflt
}

/** Factory contract: build the targets of one provider from env (empty when not configured). */
export interface FactoryCtx {
  env: EnvReader
  fetch: FetchLike
  timeoutMs: number
  log: (msg: string, data?: unknown) => void
}
export type ProviderFactory = (ctx: FactoryCtx) => Promise<ProviderTarget[]>
