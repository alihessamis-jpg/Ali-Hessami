// Fellowship procedure tally: a saved baseline count plus every Case Log entry
// logged after the baseline date whose procedure matches the tally's terms.

export interface ProcedureTally {
  id: string
  procedure: string
  labelFa: string | null
  matchTerms: string[]
  baselineCount: number
  asOf: string // ISO date
  sort: number
}

export interface TallyEntry {
  date: string
  procedure?: string | null
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[\s\-_]+/g, ' ').trim()
}

export function entryMatchesTally(entry: TallyEntry, tally: ProcedureTally): boolean {
  if (!entry.procedure) return false
  const p = norm(entry.procedure)
  const terms = tally.matchTerms.length ? tally.matchTerms : [tally.procedure]
  return terms.some((t) => t.trim() && p.includes(norm(t)))
}

/** Entries counted on top of the baseline (strictly after `asOf`). */
export function newSinceBaseline(entries: TallyEntry[], tally: ProcedureTally): number {
  const cutoff = tally.asOf.slice(0, 10)
  return entries.filter((e) => e.date.slice(0, 10) > cutoff && entryMatchesTally(e, tally)).length
}

export function tallyTotal(entries: TallyEntry[], tally: ProcedureTally): number {
  return tally.baselineCount + newSinceBaseline(entries, tally)
}
