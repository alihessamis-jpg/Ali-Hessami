import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import type { AttendingConsult, AttendingConsultDraft, ConsultSetting } from '../../types/domain'

interface AttendingConsultRow {
  id: string
  patient_id: string | null
  consult_date: string
  setting: string | null
  chief_complaint: string | null
  history_summary: string | null
  exam_summary: string | null
  labs_summary: string | null
  your_assessment: string | null
  attending_name: string | null
  attending_approach: string | null
  diagnosis_final: string | null
  notes: string | null
  built_case_id: string | null
  patient_name?: string | null
  file_no?: string | null
  patient_age?: string | null
  patient_sex?: string | null
  ward?: string | null
  consult_question?: string | null
  your_plan?: string | null
  attending_plan?: string | null
  ai_conversation_id?: string | null
}

function toDomain(row: AttendingConsultRow): AttendingConsult {
  return {
    id: row.id,
    patientId: row.patient_id,
    consultDate: row.consult_date,
    setting: row.setting as ConsultSetting | null,
    chiefComplaint: row.chief_complaint,
    historySummary: row.history_summary,
    examSummary: row.exam_summary,
    labsSummary: row.labs_summary,
    yourAssessment: row.your_assessment,
    attendingName: row.attending_name,
    attendingApproach: row.attending_approach,
    diagnosisFinal: row.diagnosis_final,
    notes: row.notes,
    builtCaseId: row.built_case_id,
    patientName: row.patient_name ?? null,
    fileNo: row.file_no ?? null,
    patientAge: row.patient_age ?? null,
    patientSex: row.patient_sex ?? null,
    ward: row.ward ?? null,
    consultQuestion: row.consult_question ?? null,
    yourPlan: row.your_plan ?? null,
    attendingPlan: row.attending_plan ?? null,
    aiConversationId: row.ai_conversation_id ?? null,
  }
}

export async function listAttendingConsults(): Promise<AttendingConsult[]> {
  const { data, error } = await supabase
    .from('attending_consults')
    .select('*')
    .order('consult_date', { ascending: false })
  if (error) throw error
  return (data as AttendingConsultRow[]).map(toDomain)
}

export async function getAttendingConsult(id: string): Promise<AttendingConsult> {
  const { data, error } = await supabase.from('attending_consults').select('*').eq('id', id).single()
  if (error) throw error
  return toDomain(data as AttendingConsultRow)
}

export async function addAttendingConsult(draft: AttendingConsultDraft): Promise<AttendingConsult> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  const { data, error } = await supabase
    .from('attending_consults')
    .insert({
      owner_id: user.id,
      patient_id: draft.patientId || null,
      consult_date: draft.consultDate,
      setting: draft.setting || null,
      chief_complaint: draft.chiefComplaint || null,
      history_summary: draft.historySummary || null,
      exam_summary: draft.examSummary || null,
      labs_summary: draft.labsSummary || null,
      your_assessment: draft.yourAssessment || null,
      attending_name: draft.attendingName || null,
      attending_approach: draft.attendingApproach || null,
      diagnosis_final: draft.diagnosisFinal || null,
      notes: draft.notes || null,
      built_case_id: draft.builtCaseId || null,
    })
    .select()
    .single()
  if (error) throw error
  return toDomain(data as AttendingConsultRow)
}

export async function updateAttendingConsult(id: string, draft: AttendingConsultDraft): Promise<AttendingConsult> {
  const { data, error } = await supabase
    .from('attending_consults')
    .update({
      patient_id: draft.patientId || null,
      consult_date: draft.consultDate,
      setting: draft.setting || null,
      chief_complaint: draft.chiefComplaint || null,
      history_summary: draft.historySummary || null,
      exam_summary: draft.examSummary || null,
      labs_summary: draft.labsSummary || null,
      your_assessment: draft.yourAssessment || null,
      attending_name: draft.attendingName || null,
      attending_approach: draft.attendingApproach || null,
      diagnosis_final: draft.diagnosisFinal || null,
      notes: draft.notes || null,
    })
    .eq('id', id)
    .select()
    .single()
  if (error) throw error
  return toDomain(data as AttendingConsultRow)
}

export async function markConsultCaseBuilt(id: string, caseId: string): Promise<void> {
  const { error } = await supabase.from('attending_consults').update({ built_case_id: caseId }).eq('id', id)
  if (error) throw error
}

export async function deleteAttendingConsult(id: string): Promise<void> {
  const { error } = await supabase.from('attending_consults').delete().eq('id', id)
  if (error) throw error
}

// ---- Consults section (/consults). These write the new columns too, so they
// need consults_migration.sql; the Study Hub panel above keeps using the
// original columns only.

const FULL_FIELDS = (d: AttendingConsultDraft) => ({
  patient_id: d.patientId || null,
  consult_date: d.consultDate,
  setting: d.setting || null,
  chief_complaint: d.chiefComplaint || null,
  history_summary: d.historySummary || null,
  exam_summary: d.examSummary || null,
  labs_summary: d.labsSummary || null,
  your_assessment: d.yourAssessment || null,
  attending_name: d.attendingName || null,
  attending_approach: d.attendingApproach || null,
  diagnosis_final: d.diagnosisFinal || null,
  notes: d.notes || null,
  patient_name: d.patientName || null,
  file_no: d.fileNo || null,
  patient_age: d.patientAge || null,
  patient_sex: d.patientSex || null,
  ward: d.ward || null,
  consult_question: d.consultQuestion || null,
  your_plan: d.yourPlan || null,
  attending_plan: d.attendingPlan || null,
})

export async function saveConsult(id: string | null, draft: AttendingConsultDraft): Promise<AttendingConsult> {
  if (id) {
    const { data, error } = await supabase.from('attending_consults').update(FULL_FIELDS(draft)).eq('id', id).select().single()
    if (error) throw error
    return toDomain(data as AttendingConsultRow)
  }
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  const { data, error } = await supabase
    .from('attending_consults')
    .insert({ owner_id: user.id, ...FULL_FIELDS(draft) })
    .select()
    .single()
  if (error) throw error
  return toDomain(data as AttendingConsultRow)
}

export async function setConsultConversation(id: string, conversationId: string | null): Promise<void> {
  const { error } = await supabase.from('attending_consults').update({ ai_conversation_id: conversationId }).eq('id', id)
  if (error) throw error
}
