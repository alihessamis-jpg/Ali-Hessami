import type { LusWithdrawalReason } from '../types/domain'

// Eligibility items as listed in the proposal (SUMS research questionnaire,
// section 12-b; sessions/week changed from >= 3 to >= 2 by the supervisor on
// 2026-12-14), so the CONSORT flow and the
// thesis "methods" table can be built straight from the stored checklists.
export const LUS_INCLUSION_CRITERIA = [
  'Age < 20 years',
  'CKD stage 5 (eGFR < 15) / ESKD',
  'Maintenance HD for ≥ 1 month',
  '≥ 2 HD sessions per week (regular schedule)',
  'Written informed consent (parent / guardian; the patient if ≥ 18 years)',
]

export const LUS_EXCLUSION_CRITERIA = [
  'Interstitial lung disease',
  'Pneumonia in the last 4 weeks',
  'History of lung surgery',
  'Active malignancy',
  'Active infection / severe concurrent illness',
  'Known severe psychiatric disorder',
  'Pregnancy',
  'Drug or alcohol misuse',
  'Inadequate LUS image quality (obesity, chest deformity, non-cooperation)',
]

export const LUS_COMORBIDITIES = [
  'Hypertension',
  'Cardiomyopathy / heart failure',
  'Congenital heart disease',
  'Diabetes',
  'Chronic lung disease',
  'Neurological impairment',
  'Previous kidney transplant',
  'Bilateral nephrectomy',
  'Pleural effusion / ascites at baseline',
]

// Things that change volume status or BP independently of the dry-weight
// intervention. Recorded at every time point so they can be balanced
// between arms or adjusted for in the analysis.
export const LUS_COINTERVENTIONS = [
  'Antihypertensive started / stopped / dose changed',
  'Diuretic (furosemide) started / changed',
  'ESA (erythropoietin) dose changed',
  'Dialysate Na or temperature changed',
  'Session duration changed',
  'Sessions per week changed',
  'Dialyzer / modality changed (HD ↔ HDF)',
  'Diet / fluid-restriction counselling given',
  'Albumin or blood transfusion',
  'IV fluids or blood product outside dialysis',
]

export const WITHDRAWAL_LABELS: Record<LusWithdrawalReason, string> = {
  transplant: 'Kidney transplant',
  transfer: 'Transfer to another dialysis center',
  death: 'Death',
  switch_to_pd: 'Switch to peritoneal dialysis',
  non_cooperation: 'Repeated non-cooperation with ultrasound',
  consent_withdrawn: 'Consent withdrawn',
  other: 'Other',
}


// Names offered in the antihypertensive picker (names only, no doses: the
// clinician types the dose the child actually takes). Any other name can be typed.
export const LUS_ANTIHYPERTENSIVE_DRUGS = [
  'Amlodipine',
  'Nifedipine',
  'Enalapril',
  'Captopril',
  'Lisinopril',
  'Losartan',
  'Valsartan',
  'Propranolol',
  'Atenolol',
  'Metoprolol',
  'Carvedilol',
  'Labetalol',
  'Hydralazine',
  'Minoxidil',
  'Prazosin',
  'Clonidine',
  'Furosemide',
  'Spironolactone',
]

export const LUS_DOSE_UNITS = ['mg', 'mcg', 'mg/kg']
export const LUS_DOSE_FREQUENCIES = ['Daily', 'BID', 'TID', 'QID', 'QOD (non-HD days)', 'Post-HD only', 'PRN']

// True when two regimens differ (a drug added/stopped or dose/frequency changed).
export function regimenChanged(
  a: { drug: string; dose: string; unit: string; frequency: string }[],
  b: { drug: string; dose: string; unit: string; frequency: string }[]
): boolean {
  const key = (r: { drug: string; dose: string; unit: string; frequency: string }[]) =>
    r
      .filter((x) => x.drug.trim())
      .map((x) => [x.drug.trim().toLowerCase(), x.dose.trim(), x.unit, x.frequency].join('|'))
      .sort()
      .join(';')
  return key(a) !== key(b)
}
