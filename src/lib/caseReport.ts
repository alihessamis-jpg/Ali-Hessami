// Case-report projects in Research: a project shell built from a patient's
// chart (diagnosis + underlying disease only, nothing invented) and the CARE
// reporting checklist as the writing plan.
import type { ResearchProjectDraft } from '../types/domain'

export const CASE_REPORT_DESIGN = 'Case report (CARE)'

export const CARE_STEPS = [
  'Title — «case report» + the main diagnosis / intervention',
  'Keywords (2–5)',
  'Abstract — introduction, main symptoms & findings, diagnoses, interventions, outcomes, take-away lesson',
  'Introduction — why this case is new/important, with references',
  'Patient information — de-identified demographics, main concerns, history, relevant past interventions',
  'Clinical findings — examination',
  'Timeline — key dates of the course',
  'Diagnostic assessment — labs, imaging, biopsy; diagnostic challenges; differential',
  'Therapeutic intervention — what, dose/duration, changes',
  'Follow-up & outcomes — clinician- and patient-assessed, adherence, adverse events',
  'Discussion — strengths/limits, literature review, rationale, take-away lessons',
  'Patient perspective (optional)',
  'Informed consent from parents/guardian ✔',
  'Target journal + author list',
]

export function caseReportDraft(
  patient: { diagnosis?: string | null; underlyingDisease?: string | null },
  today: string,
  title?: string,
): ResearchProjectDraft {
  const dx = patient.diagnosis?.trim() || ''
  const underlying = patient.underlyingDisease?.trim() || ''
  const name = title?.trim() || `Case report: ${[underlying, dx].filter(Boolean).join(' + ') || 'untitled'}`
  return {
    name: name.length > 140 ? `${name.slice(0, 137)}…` : name,
    createdDate: today,
    overview: [underlying && `Underlying disease: ${underlying}`, dx && `Diagnosis (from chart): ${dx}`].filter(Boolean).join('\n') || null,
    researchQuestion: null,
    objectives: null,
    studyDesign: CASE_REPORT_DESIGN,
    inclusion: null,
    exclusion: null,
    notes: null,
    literature: null,
    progress: CARE_STEPS.map((s) => `☐ ${s}`).join('\n'),
  }
}
