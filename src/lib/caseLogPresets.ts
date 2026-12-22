// Pediatric nephrology fellowship curriculum domains — used to group case
// log entries so a fellow can see which categories are under-exposed.
export const CASE_LOG_CATEGORIES = [
  'Glomerular disease',
  'AKI',
  'CKD / ESRD',
  'Hemodialysis',
  'Peritoneal dialysis',
  'Kidney transplant',
  'Hypertension',
  'Electrolyte / acid-base',
  'Tubulopathy',
  'Cystic / genetic kidney disease',
  'CAKUT / urologic',
  'Nephrolithiasis',
  'Procedure',
]

export const CASE_LOG_ROLES: Array<{ value: string; label: string }> = [
  { value: 'managed', label: 'Managed (primary)' },
  { value: 'performed', label: 'Performed' },
  { value: 'assisted', label: 'Assisted' },
  { value: 'observed', label: 'Observed' },
  { value: 'consulted', label: 'Consulted' },
]

export const CASE_LOG_SETTINGS = ['Inpatient', 'Outpatient', 'Consult', 'ICU']

// First guess of the curriculum category from a free-text diagnosis, so a
// discharged stay can be logged with one tap; the clinician can change it.
const CATEGORY_HINTS: Array<[RegExp, string]> = [
  [/transplant|graft|KTx/i, 'Kidney transplant'],
  [/peritoneal|\bPD\b|CAPD|APD/i, 'Peritoneal dialysis'],
  [/hemodialysis|\bHD\b|dialysis/i, 'Hemodialysis'],
  [/\bAKI\b|acute kidney|ATN/i, 'AKI'],
  [/CKD|ESRD|ESKD|chronic kidney/i, 'CKD / ESRD'],
  [/nephrotic|nephritis|IgA|GN\b|RPGN|crescent|lupus|HSP|IgAV|C3G|membran|FSGS|MCD|HUS|vasculitis/i, 'Glomerular disease'],
  [/hypertension|\bHTN\b/i, 'Hypertension'],
  [/hypo|hyper|acidosis|alkalosis|electrolyte|DKA/i, 'Electrolyte / acid-base'],
  [/RTA|Bartter|Gitelman|Fanconi|cystinosis|tubulopath|diabetes insipidus|NDI/i, 'Tubulopathy'],
  [/polycystic|ADPKD|ARPKD|nephronophthisis|Alport|cystic/i, 'Cystic / genetic kidney disease'],
  [/VUR|reflux|hydronephrosis|PUV|UPJ|CAKUT|dysplas|hypoplas|UTI|pyelo/i, 'CAKUT / urologic'],
  [/stone|lithiasis|calculus|nephrocalcinosis/i, 'Nephrolithiasis'],
  [/biopsy|catheter|procedure/i, 'Procedure'],
]

export function guessCaseLogCategory(diagnosis: string | null | undefined): string {
  const dx = diagnosis ?? ''
  for (const [re, cat] of CATEGORY_HINTS) if (re.test(dx)) return cat
  return CASE_LOG_CATEGORIES[0]
}
