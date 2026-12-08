import { toJalaali } from 'jalaali-js'
import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import type { Patient, PatientCareStatus, PatientDraft } from '../../types/domain'
import type { PedsHistory } from '../pedsHistory'

interface PatientRow {
  id: string
  name: string
  code: string | null
  age: number | null
  sex: string | null
  dob: string | null
  doa: string | null
  bed: string | null
  care_status: PatientCareStatus
  deceased_date: string | null
  diagnosis: string | null
  underlying_disease: string | null
  height: number | null
  weight: number | null
  height_pct: number | null
  weight_pct: number | null
  bmi_pct: number | null
  baseline_cr: number | null
  baseline_egfr: number | null
  dialysis_status: string | null
  dialysis_modality: string | null
  dialysis_start_date: string | null
  transplant_status: string | null
  chief_complaint: string | null
  hpi: string | null
  key_points: string | null
  teaching_summary: string | null
  family_hx: string | null
  pmh: string | null
  med_hx: string | null
  allergy_hx: string | null
  dialysis_hx: string | null
  transplant_hx: string | null
  vs_temp: number | null
  vs_hr: number | null
  vs_rr: number | null
  vs_bp: string | null
  vs_spo2: number | null
  ex_general: string | null
  ex_heent: string | null
  ex_cvs: string | null
  ex_resp: string | null
  ex_abd: string | null
  ex_gu: string | null
  ex_extrem: string | null
  ex_skin: string | null
  ex_neuro: string | null
  ex_edema: string | null
  ex_hydration: string | null
  peds_history?: PedsHistory | null
}

function toDomain(row: PatientRow): Patient {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    age: row.age,
    sex: row.sex,
    dob: row.dob,
    doa: row.doa,
    bed: row.bed,
    careStatus: row.care_status,
    deceasedDate: row.deceased_date,
    diagnosis: row.diagnosis,
    underlyingDisease: row.underlying_disease,
    height: row.height,
    weight: row.weight,
    heightPct: row.height_pct,
    weightPct: row.weight_pct,
    bmiPct: row.bmi_pct,
    baselineCr: row.baseline_cr,
    baselineEGFR: row.baseline_egfr,
    dialysisStatus: row.dialysis_status,
    dialysisModality: row.dialysis_modality,
    dialysisStartDate: row.dialysis_start_date,
    transplantStatus: row.transplant_status,
    chiefComplaint: row.chief_complaint,
    hpi: row.hpi,
    keyPoints: row.key_points,
    teachingSummary: row.teaching_summary,
    familyHx: row.family_hx,
    pmh: row.pmh,
    medHx: row.med_hx,
    allergyHx: row.allergy_hx,
    dialysisHx: row.dialysis_hx,
    transplantHx: row.transplant_hx,
    vsTemp: row.vs_temp,
    vsHR: row.vs_hr,
    vsRR: row.vs_rr,
    vsBP: row.vs_bp,
    vsSpo2: row.vs_spo2,
    exGeneral: row.ex_general,
    exHeent: row.ex_heent,
    exCVS: row.ex_cvs,
    exResp: row.ex_resp,
    exAbd: row.ex_abd,
    exGU: row.ex_gu,
    exExtrem: row.ex_extrem,
    exSkin: row.ex_skin,
    exNeuro: row.ex_neuro,
    exEdema: row.ex_edema,
    exHydration: row.ex_hydration,
    pedsHistory: row.peds_history ?? null,
  }
}

function toRow(patient: Partial<Patient>): Partial<Omit<PatientRow, 'id'>> {
  return {
    name: patient.name,
    code: patient.code,
    age: patient.age,
    sex: patient.sex,
    dob: patient.dob,
    doa: patient.doa,
    bed: patient.bed,
    care_status: patient.careStatus,
    deceased_date: patient.deceasedDate,
    diagnosis: patient.diagnosis,
    underlying_disease: patient.underlyingDisease,
    height: patient.height,
    weight: patient.weight,
    height_pct: patient.heightPct,
    weight_pct: patient.weightPct,
    bmi_pct: patient.bmiPct,
    baseline_cr: patient.baselineCr,
    baseline_egfr: patient.baselineEGFR,
    dialysis_status: patient.dialysisStatus,
    dialysis_modality: patient.dialysisModality,
    dialysis_start_date: patient.dialysisStartDate,
    transplant_status: patient.transplantStatus,
    chief_complaint: patient.chiefComplaint,
    hpi: patient.hpi,
    key_points: patient.keyPoints,
    teaching_summary: patient.teachingSummary,
    family_hx: patient.familyHx,
    pmh: patient.pmh,
    med_hx: patient.medHx,
    allergy_hx: patient.allergyHx,
    dialysis_hx: patient.dialysisHx,
    transplant_hx: patient.transplantHx,
    vs_temp: patient.vsTemp,
    vs_hr: patient.vsHR,
    vs_rr: patient.vsRR,
    vs_bp: patient.vsBP,
    vs_spo2: patient.vsSpo2,
    ex_general: patient.exGeneral,
    ex_heent: patient.exHeent,
    ex_cvs: patient.exCVS,
    ex_resp: patient.exResp,
    ex_abd: patient.exAbd,
    ex_gu: patient.exGU,
    ex_extrem: patient.exExtrem,
    ex_skin: patient.exSkin,
    ex_neuro: patient.exNeuro,
    ex_edema: patient.exEdema,
    ex_hydration: patient.exHydration,
  }
}

export async function listPatients(): Promise<Patient[]> {
  const { data, error } = await supabase
    .from('patients')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data as PatientRow[]).map(toDomain)
}

export async function getPatient(id: string): Promise<Patient> {
  const { data, error } = await supabase.from('patients').select('*').eq('id', id).single()
  if (error) throw error
  return toDomain(data as PatientRow)
}

export async function createPatient(draft: PatientDraft): Promise<Patient> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')

  const { data, error } = await supabase
    .from('patients')
    .insert({ ...toRow(draft), owner_id: user.id })
    .select()
    .single()
  if (error) throw error
  return toDomain(data as PatientRow)
}

export async function updatePatient(id: string, patch: Partial<Patient>): Promise<Patient> {
  const { data, error } = await supabase
    .from('patients')
    .update(toRow(patch))
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return toDomain(data as PatientRow)
}

export async function deletePatient(id: string): Promise<void> {
  const { error } = await supabase.from('patients').delete().eq('id', id)
  if (error) throw error
}

// Marks a patient expired with a date of death. Nothing else is touched --
// the chart and case log stay as-is, this only flips careStatus so
// Dashboard alerts/follow-up and the ward tabs stop surfacing them.
export async function markPatientExpired(id: string, deceasedDate: string): Promise<Patient> {
  return updatePatient(id, { careStatus: 'expired', deceasedDate })
}

// Re-admission of a discharged/outpatient patient: the same chart is reused
// (labs, imaging, meds, history, teaching summary all stay), the patient is
// moved back to the inpatient ward, today's date becomes the admission date,
// and the previous admission date is kept in key points as a dated line.
export async function readmitPatient(patient: Patient): Promise<Patient> {
  const now = new Date()
  const j = toJalaali(now)
  const today = `${j.jy}-${String(j.jm).padStart(2, '0')}-${String(j.jd).padStart(2, '0')}`
  const previous = patient.doa ? patient.doa.replace(/-/g, '/') : 'نامشخص'
  const line = `بستری مجدد ${today.replace(/-/g, '/')} — بستری قبلی از ${previous}`
  const keyPoints = patient.keyPoints?.trim() ? `${patient.keyPoints}\n${line}` : line
  return updatePatient(patient.id, { careStatus: 'inpatient', doa: today, keyPoints })
}

// Used by the Dashboard so "Needs attention" / follow-up alerts (AKI,
// anuria, abnormal labs, reminders, uropathy watches, the patient-glance
// panel) only ever count currently-active patients -- not discharged or
// expired ones -- without having to join care_status into every alert
// query individually.
export async function listActivePatientIds(): Promise<Set<string>> {
  const { data, error } = await supabase.from('patients').select('id').in('care_status', ['inpatient', 'outpatient'])
  if (error) throw error
  return new Set((data as Array<{ id: string }>).map((r) => r.id))
}

// The pediatric history wizard's structured answers live in one jsonb
// column (peds_history_migration.sql). Saved separately from updatePatient
// so a database that hasn't run that migration yet still saves every other
// field; until then the answers are kept on this device instead.
const LOCAL_KEY = (id: string) => `nephron.pedsHistory.${id}`

export function readLocalPedsHistory(id: string): PedsHistory | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY(id))
    return raw ? (JSON.parse(raw) as PedsHistory) : null
  } catch {
    return null
  }
}

export async function savePedsHistory(id: string, history: PedsHistory): Promise<'server' | 'local'> {
  const value = { ...history, updatedAt: new Date().toISOString() }
  try {
    localStorage.setItem(LOCAL_KEY(id), JSON.stringify(value))
  } catch {
    /* storage full / private mode */
  }
  const { error } = await supabase.from('patients').update({ peds_history: value }).eq('id', id)
  if (!error) return 'server'
  const missingColumn = error.code === '42703' || error.code === 'PGRST204' || /peds_history/.test(error.message ?? '')
  if (missingColumn) return 'local'
  throw error
}

/** Server copy wins unless this device has a newer unsynced one. */
export function resolvePedsHistory(patient: Patient): PedsHistory {
  const server = patient.pedsHistory ?? null
  const local = readLocalPedsHistory(patient.id)
  if (server && local) return (local.updatedAt ?? '') > (server.updatedAt ?? '') ? local : server
  return server ?? local ?? {}
}
