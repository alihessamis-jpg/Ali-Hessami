import { supabase } from '../supabaseClient'
import type { UrineOutputEntry, UrineOutputEntryDraft } from '../../types/domain'
import { applyPending, hasPendingOp, isOfflineError, newRowId, queueOp } from '../offlineOutbox'

// Urine output entries can be added and deleted offline: the change is kept on
// this device (lib/offlineOutbox.ts) and sent to Supabase once back online.

interface UrineOutputRow {
  id: string
  patient_id: string
  recorded_at: string
  volume_ml: number
  duration_hours: number
  notes: string | null
}

function toDomain(row: UrineOutputRow): UrineOutputEntry {
  return {
    id: row.id,
    patientId: row.patient_id,
    recordedAt: row.recorded_at,
    volumeMl: row.volume_ml,
    durationHours: row.duration_hours,
    notes: row.notes,
  }
}

export async function listUrineOutputEntries(patientId: string): Promise<UrineOutputEntry[]> {
  const { data, error } = await supabase
    .from('urine_output_entries')
    .select('*')
    .eq('patient_id', patientId)
    .order('recorded_at', { ascending: false })
  if (error && !isOfflineError(error)) throw error
  const rows = await applyPending('urine_output_entries', (data ?? []) as UrineOutputRow[], (r) => r.patient_id === patientId)
  // newest first; compare as times, since the server and the device may format them differently
  return rows.sort((a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at)).map(toDomain)
}

export async function addUrineOutputEntry(draft: UrineOutputEntryDraft): Promise<UrineOutputEntry> {
  const row: UrineOutputRow = {
    id: newRowId(),
    patient_id: draft.patientId,
    recorded_at: draft.recordedAt,
    volume_ml: draft.volumeMl,
    duration_hours: draft.durationHours,
    notes: draft.notes ?? null,
  }
  const { data, error } = await supabase.from('urine_output_entries').insert(row).select().single()
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'insert', table: 'urine_output_entries', id: row.id, row: { ...row } })
    return toDomain(row)
  }
  return toDomain(data as UrineOutputRow)
}

export async function deleteUrineOutputEntry(id: string): Promise<void> {
  if (await hasPendingOp(id)) return queueOp({ kind: 'delete', table: 'urine_output_entries', id })
  const { error } = await supabase.from('urine_output_entries').delete().eq('id', id)
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'delete', table: 'urine_output_entries', id })
  }
}
