import { supabase } from '../supabaseClient'
import { admissionIso, shamsiDoa } from '../admissionDate'
import { updatePatient } from './patients'
import type { Admission, AdmissionOutcome, Patient } from '../../types/domain'

// Admission history (admissions_migration.sql). The open stay lives on
// patients.doa; a row is written here when it ends (discharge / death) and,
// on re-admission, for a previous stay that ended before this table existed.
// If the migration hasn't been run yet, discharging still works — only the
// history row is skipped.

interface AdmissionRow {
  id: string
  patient_id: string
  admitted_on: string
  discharged_on: string | null
  diagnosis: string | null
  outcome: AdmissionOutcome | null
  notes: string | null
}

function toDomain(r: AdmissionRow): Admission {
  return {
    id: r.id,
    patientId: r.patient_id,
    admittedOn: r.admitted_on,
    dischargedOn: r.discharged_on,
    diagnosis: r.diagnosis,
    outcome: r.outcome,
    notes: r.notes,
  }
}

/** True when the error only means the admissions table isn't there yet. */
export function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false
  const msg = error.message ?? ''
  return error.code === '42P01' || error.code === 'PGRST205' || (/admissions/.test(msg) && /does not exist|schema cache/i.test(msg))
}

export async function listAdmissions(patientId: string): Promise<Admission[] | null> {
  const { data, error } = await supabase
    .from('admissions')
    .select('*')
    .eq('patient_id', patientId)
    .order('admitted_on', { ascending: false })
  if (error) {
    if (isMissingTable(error)) return null
    throw error
  }
  return (data as AdmissionRow[]).map(toDomain)
}

/**
 * Record the end of the patient's current stay (from patients.doa).
 * `onlyIfMissing` keeps an existing row as it is (used on re-admission,
 * where the old stay's end date isn't known).
 * Returns false when there was nothing to record or the table is missing.
 */
export async function closeStay(
  patient: Patient,
  end: { dischargedOn: string | null; outcome: AdmissionOutcome | null },
  onlyIfMissing = false,
): Promise<boolean> {
  const admittedOn = admissionIso(patient.doa)
  if (!admittedOn) return false
  const dischargedOn = end.dischargedOn && end.dischargedOn >= admittedOn ? end.dischargedOn : end.dischargedOn ? admittedOn : null
  const row = {
    patient_id: patient.id,
    admitted_on: admittedOn,
    discharged_on: dischargedOn,
    diagnosis: patient.diagnosis?.trim() || null,
    outcome: end.outcome,
  }
  const { error } = await supabase
    .from('admissions')
    .upsert(row, { onConflict: 'patient_id,admitted_on', ignoreDuplicates: onlyIfMissing })
  if (error) {
    if (isMissingTable(error)) return false
    throw error
  }
  return true
}

/** Discharge: close the stay with its date, then move the patient out of the ward. */
export async function dischargePatient(patient: Patient, dischargedOn: string): Promise<{ patient: Patient; recorded: boolean }> {
  const recorded = await closeStay(patient, { dischargedOn, outcome: 'discharged' })
  const updated = await updatePatient(patient.id, { careStatus: 'discharged' })
  return { patient: updated, recorded }
}

/**
 * Re-admission: keep the previous stay in the history (without inventing
 * an end date if it wasn't recorded), then open a new stay today. The same
 * chart is reused; the old key-points line is still added for continuity.
 */
export async function readmitWithHistory(patient: Patient): Promise<Patient> {
  await closeStay(patient, { dischargedOn: null, outcome: null }, true).catch(() => false)
  const today = shamsiDoa()
  const previous = patient.doa ? patient.doa.replace(/-/g, '/') : 'نامشخص'
  const line = `بستری مجدد ${today.replace(/-/g, '/')} — بستری قبلی از ${previous}`
  const keyPoints = patient.keyPoints?.trim() ? `${patient.keyPoints}\n${line}` : line
  return updatePatient(patient.id, { careStatus: 'inpatient', doa: today, keyPoints })
}

export async function updateAdmission(id: string, patch: { dischargedOn?: string | null; diagnosis?: string | null; outcome?: AdmissionOutcome | null; notes?: string | null }): Promise<Admission> {
  const row: Record<string, unknown> = {}
  if ('dischargedOn' in patch) row.discharged_on = patch.dischargedOn
  if ('diagnosis' in patch) row.diagnosis = patch.diagnosis
  if ('outcome' in patch) row.outcome = patch.outcome
  if ('notes' in patch) row.notes = patch.notes
  const { data, error } = await supabase.from('admissions').update(row).eq('id', id).select().single()
  if (error) throw error
  return toDomain(data as AdmissionRow)
}

export async function deleteAdmission(id: string): Promise<void> {
  const { error } = await supabase.from('admissions').delete().eq('id', id)
  if (error) throw error
}
