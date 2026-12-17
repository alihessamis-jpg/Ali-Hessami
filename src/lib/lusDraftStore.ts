// On-device draft for the LUS thesis session form. Hospital Wi-Fi drops and
// the form is filled over several hours at the bedside (pre-HD, during, post-
// HD), so everything typed is kept in this browser until the server confirms
// the save. Storage can be unavailable (private mode, quota) — every call is
// wrapped and simply does nothing then.

export interface StoredLusDraft<T> {
  savedAt: string
  draft: T
}

const PREFIX = 'nephron.lusDraft.'
const MAX_AGE_MS = 14 * 24 * 3_600_000

export function lusDraftKey(patientId: string, sessionId: string | null | undefined): string {
  return `${PREFIX}${patientId}.${sessionId ?? 'new'}`
}

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function saveLusDraft<T>(key: string, draft: T, now: Date = new Date()): void {
  try {
    storage()?.setItem(key, JSON.stringify({ savedAt: now.toISOString(), draft }))
  } catch {
    /* quota / unavailable */
  }
}

export function loadLusDraft<T>(key: string, now: Date = new Date()): StoredLusDraft<T> | null {
  try {
    const raw = storage()?.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredLusDraft<T>
    if (!parsed || typeof parsed.savedAt !== 'string' || parsed.draft == null) return null
    if (now.getTime() - Date.parse(parsed.savedAt) > MAX_AGE_MS) {
      clearLusDraft(key)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function clearLusDraft(key: string): void {
  try {
    storage()?.removeItem(key)
  } catch {
    /* ignore */
  }
}
