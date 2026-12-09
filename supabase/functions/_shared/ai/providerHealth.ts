// Nephron AI Multi-Engine — provider/model cooldowns.
//
// Edge Function instances come and go, so in-memory state alone is not
// trusted: cooldowns are written to public.ai_provider_health (service-role
// only, RLS with no policies) and read back at the start of each request. The
// in-memory map is a fast cache and the fallback when the table can't be
// reached. Cooldowns are advisory: losing one only costs an extra 429.

export interface HealthRecord {
  cooldownUntil: number // epoch ms
  kind: string
  /** last error / success times (epoch ms), when the backend keeps them */
  lastErrorAt?: number
  lastSuccessAt?: number
}

/** Errors that say «this provider is struggling right now» (not a quota or a bad request). */
export const TRANSIENT_ERROR_KINDS = new Set<string>(['unavailable', 'timeout', 'network', 'server'])

/** A transient failure this soon after another one (with no success in between) counts as a repeat. */
export const REPEAT_FAILURE_WINDOW_MS = 15 * 60_000

export interface HealthBackend {
  load(keys: string[]): Promise<Record<string, HealthRecord>>
  setCooldown(key: string, untilMs: number, kind: string): Promise<void>
  markSuccess(key: string): Promise<void>
}

export const targetKey = (t: { provider: string; model: string }) => `${t.provider}/${t.model}`

// survives between requests on a warm instance
const memory = new Map<string, HealthRecord>()
// last transient failure per target, cleared by a success
const lastTransientFailure = new Map<string, number>()
export function _resetHealthMemory() {
  memory.clear()
  lastTransientFailure.clear()
}

export class HealthStore {
  private loaded = false
  constructor(
    private backend: HealthBackend | null,
    private now: () => number = Date.now,
    private log: (msg: string, data?: unknown) => void = () => {},
  ) {}

  /** Read persisted cooldowns once per request (merged with memory: the later wins). */
  async preload(keys: string[]): Promise<void> {
    if (this.loaded || !this.backend) return
    this.loaded = true
    try {
      const rows = await this.backend.load(keys)
      for (const [k, r] of Object.entries(rows)) {
        const m = memory.get(k)
        if (r.cooldownUntil > this.now() && (!m || r.cooldownUntil > m.cooldownUntil)) memory.set(k, r)
        const failedLast = r.lastErrorAt != null && (r.lastSuccessAt == null || r.lastErrorAt > r.lastSuccessAt)
        if (failedLast && TRANSIENT_ERROR_KINDS.has(r.kind) && r.lastErrorAt! > (lastTransientFailure.get(k) ?? 0)) lastTransientFailure.set(k, r.lastErrorAt!)
      }
    } catch (e) {
      this.log('health load failed (using memory only)', String(e))
    }
  }

  /** ms left on this target's cooldown, or 0. */
  remaining(key: string): number {
    const r = memory.get(key)
    if (!r) return 0
    const left = r.cooldownUntil - this.now()
    if (left <= 0) {
      memory.delete(key)
      return 0
    }
    return left
  }

  /**
   * True when this target already failed transiently (timeout, unavailable, …)
   * within the last REPEAT_FAILURE_WINDOW_MS with no success since — the caller
   * then uses a longer cooldown so the next requests stop waiting on it.
   */
  isRepeatFailure(key: string, kind: string): boolean {
    if (!TRANSIENT_ERROR_KINDS.has(kind)) return false
    const at = lastTransientFailure.get(key)
    return at != null && this.now() - at <= REPEAT_FAILURE_WINDOW_MS
  }

  /** Remember a failed attempt (only transient kinds count towards a repeat). */
  noteFailure(key: string, kind: string): void {
    if (TRANSIENT_ERROR_KINDS.has(kind)) lastTransientFailure.set(key, this.now())
  }

  async cooldown(key: string, ms: number, kind: string): Promise<void> {
    if (ms <= 0) return
    const until = this.now() + ms
    const cur = memory.get(key)
    if (!cur || cur.cooldownUntil < until) memory.set(key, { cooldownUntil: until, kind })
    try {
      await this.backend?.setCooldown(key, until, kind)
    } catch (e) {
      this.log('health save failed', String(e))
    }
  }

  async success(key: string): Promise<void> {
    memory.delete(key)
    lastTransientFailure.delete(key)
    try {
      await this.backend?.markSuccess(key)
    } catch (e) {
      this.log('health save failed', String(e))
    }
  }
}

/** Backend over public.ai_provider_health with a service-role Supabase client. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function supabaseHealthBackend(admin: any): HealthBackend {
  return {
    async load(keys) {
      const { data, error } = await admin
        .from('ai_provider_health')
        .select('key, cooldown_until, last_error_kind, last_error_at, last_success_at')
        .in('key', keys)
      if (error) throw new Error(error.message)
      const out: Record<string, HealthRecord> = {}
      for (const r of data ?? []) {
        out[r.key] = {
          cooldownUntil: r.cooldown_until ? Date.parse(r.cooldown_until) : 0,
          kind: r.last_error_kind ?? '',
          lastErrorAt: r.last_error_at ? Date.parse(r.last_error_at) : undefined,
          lastSuccessAt: r.last_success_at ? Date.parse(r.last_success_at) : undefined,
        }
      }
      return out
    },
    async setCooldown(key, untilMs, kind) {
      const [provider, ...rest] = key.split('/')
      const { error } = await admin.from('ai_provider_health').upsert(
        { key, provider, model: rest.join('/'), cooldown_until: new Date(untilMs).toISOString(), last_error_kind: kind, last_error_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      )
      if (error) throw new Error(error.message)
    },
    async markSuccess(key) {
      const [provider, ...rest] = key.split('/')
      const { error } = await admin.from('ai_provider_health').upsert(
        { key, provider, model: rest.join('/'), cooldown_until: null, last_success_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        { onConflict: 'key' },
      )
      if (error) throw new Error(error.message)
    },
  }
}
