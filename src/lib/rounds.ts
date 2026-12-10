// Morning rounds: the ward handoff data (lib/handoff.ts) turned into an
// interactive list for the phone — which patients were seen today, the last
// note's assessment/plan, which labs are new today, and a one-line lab
// summary the quick note can start from. Pure: nothing clinical is added
// here, only what the clinician already recorded.

import type { HandoffLab, HandoffPatient } from './handoff'
import type { ProgressNote } from '../types/domain'

export interface PatientNotes {
  /** a note already written today, if any (the latest one) */
  today: ProgressNote | null
  /** the latest note from before today — "yesterday's plan" */
  previous: ProgressNote | null
}

/** Today's note and the latest earlier note, per patient. */
export function notesByPatient(notes: ProgressNote[], today: string): Map<string, PatientNotes> {
  const out = new Map<string, PatientNotes>()
  const sorted = [...notes].sort((a, b) => b.date.localeCompare(a.date))
  for (const n of sorted) {
    const cur = out.get(n.patientId) ?? { today: null, previous: null }
    const day = n.date.slice(0, 10)
    if (day === today) {
      if (!cur.today) cur.today = n
    } else if (day < today && !cur.previous) {
      cur.previous = n
    }
    out.set(n.patientId, cur)
  }
  return out
}

export function isNewToday(lab: Pick<HandoffLab, 'date'>, today: string): boolean {
  return lab.date.slice(0, 10) === today
}

/** Unseen patients first; each group keeps the handoff (bed) order. */
export function orderForRounds<T extends Pick<HandoffPatient, 'patient'>>(rows: T[], seen: ReadonlySet<string>): T[] {
  return [...rows.filter((r) => !seen.has(r.patient.id)), ...rows.filter((r) => seen.has(r.patient.id))]
}

const ARROW = { up: '↑', down: '↓', same: '→' } as const

/** "Cr 0.5 ↓ (0.9), K 4.6" — the recorded values only, for the note's O. */
export function labsLine(labs: HandoffLab[], egfr: number | null): string {
  const parts = labs.map((l) => {
    const trend = l.trend && l.previous != null ? ` ${ARROW[l.trend]} (${l.previous})` : ''
    return `${l.short} ${l.value}${trend}`
  })
  if (egfr != null) parts.push(`eGFR ${egfr}`)
  return parts.join(', ')
}

/** Short one-line preview of a note's A/P for the card. */
export function planPreview(note: ProgressNote | null): { a: string; p: string } | null {
  if (!note) return null
  const clean = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  const a = clean(note.A)
  const p = clean(note.P)
  if (!a && !p) return null
  return { a, p }
}

// ── "seen" ticks: kept on this device only, one list per day ──

const SEEN_PREFIX = 'nephron:rounds:seen:'

export function seenKey(today: string): string {
  return SEEN_PREFIX + today
}

export function loadSeen(today: string, storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  try {
    const raw = storage.getItem(seenKey(today))
    const list = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

export function saveSeen(
  today: string,
  seen: ReadonlySet<string>,
  storage: Pick<Storage, 'setItem' | 'removeItem' | 'key' | 'length'> = localStorage,
): void {
  try {
    storage.setItem(seenKey(today), JSON.stringify([...seen]))
    // forget earlier days
    const old: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i)
      if (k && k.startsWith(SEEN_PREFIX) && k !== seenKey(today)) old.push(k)
    }
    old.forEach((k) => storage.removeItem(k))
  } catch {
    /* storage full or blocked: ticks just won't persist */
  }
}
