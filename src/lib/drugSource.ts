import type { DrugRefEntry } from '../types/domain'

/**
 * Short source badge for a drug_reference entry. The Harriet Lane formulary
 * rows (source_key 'hl23:…') keep "Harriet Lane 23e · p."; entries the
 * clinician added from another source (e.g. 'utd:…' = an UpToDate pediatric
 * drug monograph) show that source instead.
 */
export function drugSourceShort(e: Pick<DrugRefEntry, 'sourceKey' | 'source' | 'sourcePages'>): string {
  if (e.sourceKey?.startsWith('hl23:')) return `Harriet Lane 23e · ${e.sourcePages ?? ''}`.trim()
  if (e.sourceKey?.startsWith('utd:')) return 'UpToDate · Pediatric drug information'
  return e.source ?? 'Nephron'
}

export function isHarrietLane(e: Pick<DrugRefEntry, 'sourceKey'>): boolean {
  return !!e.sourceKey?.startsWith('hl23:')
}
