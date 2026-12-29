import { supabase } from '../supabaseClient'
import type { ProcedureTally } from '../procedureTally'

interface TallyRow {
  id: string
  procedure: string
  label_fa: string | null
  match_terms: string[] | null
  baseline_count: number
  as_of: string
  sort: number
}

function toDomain(r: TallyRow): ProcedureTally {
  return {
    id: r.id,
    procedure: r.procedure,
    labelFa: r.label_fa,
    matchTerms: r.match_terms ?? [],
    baselineCount: r.baseline_count,
    asOf: r.as_of,
    sort: r.sort,
  }
}

export async function listProcedureTallies(): Promise<ProcedureTally[]> {
  const { data, error } = await supabase
    .from('procedure_tallies')
    .select('id, procedure, label_fa, match_terms, baseline_count, as_of, sort')
    .order('sort')
  if (error) throw error
  return ((data ?? []) as TallyRow[]).map(toDomain)
}

/** Correct a tally: sets the total as of today (later Case Log entries add on top). */
export async function setProcedureTallyCount(id: string, count: number): Promise<ProcedureTally> {
  const { data, error } = await supabase
    .from('procedure_tallies')
    .update({ baseline_count: Math.max(0, Math.round(count)), as_of: new Date().toISOString().slice(0, 10), updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, procedure, label_fa, match_terms, baseline_count, as_of, sort')
    .single()
  if (error) throw error
  return toDomain(data as TallyRow)
}
