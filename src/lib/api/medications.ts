import { supabase } from '../supabaseClient'
import type { Medication, MedicationDraft } from '../../types/domain'
import { applyPending, definedOnly, hasPendingOp, isOfflineError, newRowId, queueOp } from '../offlineOutbox'

// Medications can be added, edited and deleted offline: the change is kept on
// this device (lib/offlineOutbox.ts) and sent to Supabase once back online.

interface MedicationRow {
  id: string
  patient_id: string
  name: string
  dose: string | null
  dose_kg: number | null
  route: string | null
  freq: string | null
  start_date: string | null
  stop_date: string | null
  indication: string | null
  renal_adj: string | null
  notes: string | null
  active: boolean
}

function toDomain(row: MedicationRow): Medication {
  return {
    id: row.id,
    patientId: row.patient_id,
    name: row.name,
    dose: row.dose,
    doseKg: row.dose_kg,
    route: row.route,
    freq: row.freq,
    start: row.start_date,
    stop: row.stop_date,
    indication: row.indication,
    renalAdj: row.renal_adj,
    notes: row.notes,
    active: row.active,
  }
}

export async function listMedications(patientId: string): Promise<Medication[]> {
  const { data, error } = await supabase
    .from('medications')
    .select('*')
    .eq('patient_id', patientId)
    .order('active', { ascending: false })
  if (error && !isOfflineError(error)) throw error
  const rows = await applyPending('medications', (data ?? []) as MedicationRow[], (r) => r.patient_id === patientId)
  // active first, the server's order otherwise kept
  return rows.map((r, i) => ({ r, i })).sort((a, b) => Number(b.r.active) - Number(a.r.active) || a.i - b.i).map(({ r }) => toDomain(r))
}

/** Active medications of several patients at once (ward handoff sheet). */
export async function listActiveMedicationsForPatients(patientIds: string[]): Promise<Medication[]> {
  if (patientIds.length === 0) return []
  const { data, error } = await supabase
    .from('medications')
    .select('*')
    .in('patient_id', patientIds)
    .eq('active', true)
    .order('name')
  if (error && !isOfflineError(error)) throw error
  const rows = await applyPending(
    'medications',
    (data ?? []) as MedicationRow[],
    (r) => patientIds.includes(r.patient_id) && r.active
  )
  return rows
    .filter((r) => r.active)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(toDomain)
}

export async function addMedication(draft: MedicationDraft): Promise<Medication> {
  const row: MedicationRow = {
    id: newRowId(),
    patient_id: draft.patientId,
    name: draft.name,
    dose: draft.dose ?? null,
    dose_kg: draft.doseKg ?? null,
    route: draft.route ?? null,
    freq: draft.freq ?? null,
    start_date: draft.start ?? null,
    stop_date: draft.stop ?? null,
    indication: draft.indication ?? null,
    renal_adj: draft.renalAdj ?? null,
    notes: draft.notes ?? null,
    active: draft.active,
  }
  const { data, error } = await supabase.from('medications').insert(row).select().single()
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'insert', table: 'medications', id: row.id, row: { ...row } })
    return toDomain(row)
  }
  return toDomain(data as MedicationRow)
}

/** `current` (the medication as shown) lets an offline edit show the full row straight away. */
export async function updateMedication(id: string, patch: Partial<Medication>, current?: Medication): Promise<Medication> {
  const changes = definedOnly({
    name: patch.name,
    dose: patch.dose,
    dose_kg: patch.doseKg,
    route: patch.route,
    freq: patch.freq,
    start_date: patch.start,
    stop_date: patch.stop,
    indication: patch.indication,
    renal_adj: patch.renalAdj,
    notes: patch.notes,
    active: patch.active,
  })
  const offlineResult = async () => {
    await queueOp({ kind: 'update', table: 'medications', id, row: changes })
    let base = current
    if (!base) {
      const [queued] = await applyPending('medications', [] as MedicationRow[], (r) => r.id === id)
      base = queued ? toDomain(queued) : undefined
    }
    return { ...base, ...definedOnly(patch as Record<string, unknown>), id } as Medication
  }
  if (await hasPendingOp(id)) return offlineResult()
  const { data, error } = await supabase.from('medications').update(changes).eq('id', id).select().single()
  if (error) {
    if (!isOfflineError(error)) throw error
    return offlineResult()
  }
  return toDomain(data as MedicationRow)
}

export async function deleteMedication(id: string): Promise<void> {
  if (await hasPendingOp(id)) return queueOp({ kind: 'delete', table: 'medications', id })
  const { error } = await supabase.from('medications').delete().eq('id', id)
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'delete', table: 'medications', id })
  }
}
