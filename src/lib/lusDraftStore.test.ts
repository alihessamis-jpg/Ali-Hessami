import { beforeEach, describe, expect, it } from 'vitest'
import { clearLusDraft, loadLusDraft, lusDraftKey, saveLusDraft } from './lusDraftStore'

class MemStorage {
  m = new Map<string, string>()
  getItem(k: string) { return this.m.get(k) ?? null }
  setItem(k: string, v: string) { this.m.set(k, v) }
  removeItem(k: string) { this.m.delete(k) }
}

beforeEach(() => {
  ;(globalThis as unknown as { window: { localStorage: MemStorage } }).window = { localStorage: new MemStorage() }
})

describe('lusDraftStore', () => {
  it('round-trips a draft per patient and session', () => {
    const k = lusDraftKey('p1', null)
    expect(k).toBe('nephron.lusDraft.p1.new')
    saveLusDraft(k, { preHdWeightKg: 20 })
    expect(loadLusDraft<{ preHdWeightKg: number }>(k)?.draft.preHdWeightKg).toBe(20)
    clearLusDraft(k)
    expect(loadLusDraft(k)).toBeNull()
  })
  it('drops drafts older than 14 days', () => {
    const k = lusDraftKey('p1', 's1')
    saveLusDraft(k, { a: 1 }, new Date('2026-01-01T00:00:00Z'))
    expect(loadLusDraft(k, new Date('2026-01-20T00:00:00Z'))).toBeNull()
  })
  it('never throws when storage is unavailable', () => {
    ;(globalThis as unknown as { window: unknown }).window = {
      get localStorage(): Storage { throw new Error('denied') },
    }
    expect(() => saveLusDraft('k', {})).not.toThrow()
    expect(loadLusDraft('k')).toBeNull()
  })
})
