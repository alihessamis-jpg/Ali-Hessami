import { supabase } from '../supabaseClient'
import type { PatientReminder, PatientReminderDraft } from '../../types/domain'
import { applyPending, hasPendingOp, isOfflineError, newRowId, queueOp } from '../offlineOutbox'
import { listPatients } from './patients'

// Reminders can be added, ticked and deleted offline: the change is kept on
// this device (lib/offlineOutbox.ts) and sent to Supabase once back online.

interface ReminderRow {
  id: string
  patient_id: string
  type: PatientReminder['type']
  title: string
  note: string | null
  event_date: string
  done: boolean
}

function toDomain(row: ReminderRow): PatientReminder {
  return {
    id: row.id,
    patientId: row.patient_id,
    type: row.type,
    title: row.title,
    note: row.note,
    eventDate: row.event_date,
    done: row.done,
  }
}

export async function listRemindersForPatient(patientId: string): Promise<PatientReminder[]> {
  const { data, error } = await supabase
    .from('patient_reminders')
    .select('*')
    .eq('patient_id', patientId)
    .order('event_date')
  if (error && !isOfflineError(error)) throw error
  const rows = await applyPending('patient_reminders', (data ?? []) as ReminderRow[], (r) => r.patient_id === patientId)
  return rows.sort(byEventDate).map(toDomain)
}

function byEventDate(a: ReminderRow, b: ReminderRow) {
  return a.event_date.localeCompare(b.event_date)
}

export async function addReminder(draft: PatientReminderDraft): Promise<PatientReminder> {
  const row: ReminderRow = {
    id: newRowId(),
    patient_id: draft.patientId,
    type: draft.type,
    title: draft.title,
    note: draft.note ?? null,
    event_date: draft.eventDate,
    done: draft.done,
  }
  const { data, error } = await supabase.from('patient_reminders').insert(row).select().single()
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'insert', table: 'patient_reminders', id: row.id, row: { ...row } })
    return toDomain(row)
  }
  return toDomain(data as ReminderRow)
}

export async function setReminderDone(id: string, done: boolean): Promise<void> {
  if (await hasPendingOp(id)) return queueOp({ kind: 'update', table: 'patient_reminders', id, row: { done } })
  const { error } = await supabase.from('patient_reminders').update({ done }).eq('id', id)
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'update', table: 'patient_reminders', id, row: { done } })
  }
}

export async function deleteReminder(id: string): Promise<void> {
  if (await hasPendingOp(id)) return queueOp({ kind: 'delete', table: 'patient_reminders', id })
  const { error } = await supabase.from('patient_reminders').delete().eq('id', id)
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'delete', table: 'patient_reminders', id })
  }
}

export interface ActiveReminder extends PatientReminder {
  patientName: string
}

type ActiveReminderRow = ReminderRow & { patients?: { name: string } | null }

export async function listActiveReminders(): Promise<ActiveReminder[]> {
  const { data, error } = await supabase
    .from('patient_reminders')
    .select('*, patients(name)')
    .eq('done', false)
    .order('event_date')
  if (error && !isOfflineError(error)) throw error
  const merged = await applyPending('patient_reminders', (data ?? []) as ActiveReminderRow[], (r) => !r.done)
  const rows = merged.filter((r) => !r.done).sort(byEventDate)
  // a reminder added offline has no joined patient name yet: look it up
  let names: Map<string, string> | null = null
  if (rows.some((r) => !r.patients?.name)) {
    try {
      names = new Map((await listPatients()).map((p) => [p.id, p.name]))
    } catch {
      names = null
    }
  }
  return rows.map((row) => ({
    ...toDomain(row),
    patientName: row.patients?.name ?? names?.get(row.patient_id) ?? 'Unknown',
  }))
}

/** Reminders (done or not) dated within [from, to], with the patient's name — for the calendar. */
export async function listRemindersInRange(from: string, to: string): Promise<ActiveReminder[]> {
  const { data, error } = await supabase
    .from('patient_reminders')
    .select('*, patients(name)')
    .gte('event_date', from)
    .lte('event_date', to)
    .order('event_date')
  if (error && !isOfflineError(error)) throw error
  const rows = (await applyPending('patient_reminders', (data ?? []) as ActiveReminderRow[], (r) => r.event_date >= from && r.event_date <= to))
    .filter((r) => r.event_date >= from && r.event_date <= to)
    .sort(byEventDate)
  let names: Map<string, string> | null = null
  if (rows.some((r) => !r.patients?.name)) {
    try {
      names = new Map((await listPatients()).map((p) => [p.id, p.name]))
    } catch {
      names = null
    }
  }
  return rows.map((row) => ({ ...toDomain(row), patientName: row.patients?.name ?? names?.get(row.patient_id) ?? 'Unknown' }))
}

/** Move a reminder to another day (works offline like the other writes). */
export async function rescheduleReminder(id: string, eventDate: string): Promise<void> {
  const row = { event_date: eventDate }
  if (await hasPendingOp(id)) return queueOp({ kind: 'update', table: 'patient_reminders', id, row })
  const { error } = await supabase.from('patient_reminders').update(row).eq('id', id)
  if (error) {
    if (!isOfflineError(error)) throw error
    await queueOp({ kind: 'update', table: 'patient_reminders', id, row })
  }
}
