import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { addLabEntry, deleteLabEntry, listLabEntries } from '../../lib/api/labs'
import { PendingSyncChip, usePendingIds } from '../PendingSync'
import { VoiceLabEntry } from './VoiceLabEntry'
import { correctedCalcium, feNa, feUrea, kdigoStage, transferrinSaturation } from '../../lib/formulas'
import { isAbnormal } from '../../lib/labRange'
import { formatLabReferenceRange, getLabReferenceRange, isOutsideLabReferenceRange } from '../../lib/labReferenceRanges'
import {
  COLLECTION_METHODS,
  COMMON_LAB_TESTS,
  CULTURE_TESTS,
  isPositiveCulture,
  LAB_CATEGORIES,
  LAB_CATEGORY_TESTS,
  SUSCEPTIBILITY_RESULTS,
  textValueOptions,
} from '../../lib/labPresets'
import { toShamsi } from '../../lib/shamsi'
import { assessProteinuriaStatus, classifyUpcRatio, PROTEINURIA_CLASS_LABEL } from '../../lib/proteinuria'
import { assessNephriticWorkup } from '../../lib/nephriticWorkup'
import { assessHusActivity, assessHusWorkup, patientHasHus } from '../../lib/husWorkup'
import { assessCkdMbd } from '../../lib/ckdMbd'
import { assessAcidBase, NORMAL_HCO3_MEQ_L } from '../../lib/acidBase'
import { assessCkdBicarbProtocol, CKD_BICARB_ESCALATED_DOSE, CKD_BICARB_TARGET_MEQ_L } from '../../lib/ckdBicarbProtocol'
import { assessCkdScreening } from '../../lib/ckdScreening'
import { assessObstructiveCreatinineTrend, hasVurPuvOrObstruction, isCkdPatient } from '../../lib/clinicalFlags'
import { assessTubularFunction } from '../../lib/renalFunctionTests'
import { ageInMonths, ageInYears } from '../../lib/growth'
import { listMedications } from '../../lib/api/medications'
import { DEFAULT_USER_SETTINGS, getUserSettings } from '../../lib/api/settings'
import type { LabEntry, MicroSusceptibility, Patient } from '../../types/domain'
import { NephronLoader } from '../NephronLoader'
import { EgfrUnderCr, LabInterpretCard } from '../pedsKb/PatientKb'
import { latestHeight, latestWeight } from '../../lib/pedsKbForm'
import { listGrowthEntries } from '../../lib/api/growth'
import type { GrowthEntry } from '../../types/domain'

interface Props {
  patientId: string
  patient: Patient
}

function mapByDate(entries: LabEntry[], testName: string): Map<string, number> {
  const map = new Map<string, number>()
  for (const e of entries) {
    if (e.test === testName && e.value != null) map.set(e.date, e.value)
  }
  return map
}

const CUSTOM_TEST = '__custom__'

const emptyDraft = {
  date: new Date().toISOString().slice(0, 10),
  category: '',
  test: '',
  value: '',
  valueText: '',
  unit: '',
  ref: '',
  comment: '',
}

const emptyMicro = {
  organism: '',
  colonyCount: '',
  collectionMethod: '',
  onAntibiotics: false,
  susceptibilities: [{ antibiotic: '', result: 'S' as const }] as MicroSusceptibility[],
}

export function LabsTab({ patientId, patient }: Props) {
  const [entries, setEntries] = useState<LabEntry[]>([])
  const pending = usePendingIds()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [draft, setDraft] = useState(emptyDraft)
  const [micro, setMicro] = useState(emptyMicro)
  const [customTest, setCustomTest] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [activeCategory, setActiveCategory] = useState<string>('All')
  const [activeMedNames, setActiveMedNames] = useState<string[]>([])
  const [settings, setSettings] = useState(DEFAULT_USER_SETTINGS)
  // latest height/weight for eGFR under each creatinine and for «تفسیر»
  const [growth, setGrowth] = useState<GrowthEntry[]>([])
  useEffect(() => {
    listGrowthEntries(patientId).then(setGrowth).catch(() => undefined)
  }, [patientId])
  const kbHeight = latestHeight(growth, patient)
  const kbWeight = latestWeight(growth, patient)

  useEffect(() => {
    refresh()
  }, [patientId])

  useEffect(() => {
    getUserSettings()
      .then(setSettings)
      .catch(() => undefined)
  }, [])

  function refresh() {
    setLoading(true)
    listLabEntries(patientId)
      .then((rows) => setEntries(rows.slice().reverse()))
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load labs'))
      .finally(() => setLoading(false))
    listMedications(patientId)
      .then((meds) => setActiveMedNames(meds.filter((m) => m.active).map((m) => m.name.toLowerCase())))
      .catch(() => undefined)
  }

  function updateSusceptibility(index: number, patch: Partial<MicroSusceptibility>) {
    setMicro((m) => ({
      ...m,
      susceptibilities: m.susceptibilities.map((s, i) => (i === index ? { ...s, ...patch } : s)),
    }))
  }

  function addSusceptibilityRow() {
    setMicro((m) => ({ ...m, susceptibilities: [...m.susceptibilities, { antibiotic: '', result: 'S' }] }))
  }

  function removeSusceptibilityRow(index: number) {
    setMicro((m) => ({ ...m, susceptibilities: m.susceptibilities.filter((_, i) => i !== index) }))
  }

  async function handleAdd(e: FormEvent) {
    e.preventDefault()
    if (!draft.test.trim() || !draft.date) return
    const isTextValue = textValueOptions(draft.test) != null
    const isCulture = CULTURE_TESTS.has(draft.test)
    if (isCulture && !micro.organism.trim()) return
    setSubmitting(true)
    setError(null)
    try {
      const entry = await addLabEntry({
        patientId,
        date: draft.date,
        category: draft.category || null,
        test: draft.test.trim(),
        value: isTextValue || isCulture || draft.value === '' ? null : Number(draft.value),
        valueText: isTextValue ? draft.valueText || null : null,
        microDetails: isCulture
          ? {
              organism: micro.organism.trim(),
              colonyCount: micro.colonyCount || null,
              collectionMethod: micro.collectionMethod || null,
              onAntibiotics: micro.onAntibiotics,
              susceptibilities: micro.susceptibilities
                .filter((s) => s.antibiotic.trim())
                .map((s) => ({ antibiotic: s.antibiotic.trim(), result: s.result })),
            }
          : null,
        unit: draft.unit || null,
        ref: draft.ref || null,
        comment: draft.comment || null,
      })
      setEntries((prev) => [entry, ...prev])
      setDraft({ ...emptyDraft, date: draft.date, category: draft.category })
      setMicro(emptyMicro)
      setCustomTest(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add lab entry')
    } finally {
      setSubmitting(false)
    }
  }

  async function handleDelete(id: string) {
    try {
      await deleteLabEntry(id)
      setEntries((prev) => prev.filter((e) => e.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete')
    }
  }

  const presentCategories = useMemo(() => {
    const set = new Set(entries.map((e) => e.category).filter((c): c is string => !!c))
    return LAB_CATEGORIES.filter((c) => set.has(c))
  }, [entries])

  const uncategorizedCount = useMemo(() => entries.some((e) => !e.category), [entries])

  const anemiaAlert = useMemo(() => {
    const hbEntries = entries.filter((e) => e.test === 'Hemoglobin' && e.value != null)
    if (hbEntries.length === 0) return null
    const latest = hbEntries.reduce((a, b) => (b.date > a.date ? b : a))
    if (latest.value == null || latest.value >= settings.anemiaHbThreshold) return null
    return latest
  }, [entries, settings.anemiaHbThreshold])

  const albuminByDate = useMemo(() => mapByDate(entries, 'Albumin'), [entries])
  const tibcByDate = useMemo(() => mapByDate(entries, 'TIBC'), [entries])
  const sodiumByDate = useMemo(() => mapByDate(entries, 'Sodium'), [entries])
  const creatinineByDate = useMemo(() => mapByDate(entries, 'Creatinine'), [entries])
  const urineCreatinineByDate = useMemo(() => mapByDate(entries, 'Urine Creatinine'), [entries])
  const bunByDate = useMemo(() => mapByDate(entries, 'BUN'), [entries])

  const latestCreatinine = useMemo(() => {
    const crEntries = entries.filter((e) => e.test === 'Creatinine' && e.value != null)
    if (crEntries.length === 0) return null
    return crEntries.reduce((latest, e) => (e.date > latest.date ? e : latest))
  }, [entries])

  const akiStage = useMemo(() => {
    if (!patient.baselineCr || latestCreatinine?.value == null) return null
    return kdigoStage(patient.baselineCr, latestCreatinine.value, !!patient.dialysisStatus)
  }, [patient.baselineCr, patient.dialysisStatus, latestCreatinine])

  const obstructiveCrTrend = useMemo(() => {
    if (!hasVurPuvOrObstruction(patient)) return null
    return assessObstructiveCreatinineTrend(entries, patient.baselineCr)
  }, [entries, patient])

  const firstMorningUpcByDate = useMemo(() => mapByDate(entries, 'Urine Pro/Cr - First Morning'), [entries])

  const proteinuriaStatus = useMemo(() => assessProteinuriaStatus(entries), [entries])

  const nephriticWorkup = useMemo(() => assessNephriticWorkup(entries), [entries])

  const husWorkup = useMemo(() => assessHusWorkup(patient, entries), [patient, entries])

  const husActivity = useMemo(
    () => assessHusActivity(patient, entries, settings.husLdhUpperLimit),
    [patient, entries, settings.husLdhUpperLimit]
  )

  const isCkd = isCkdPatient(patient)

  const ckdMbd = useMemo(() => {
    if (!isCkd || (!patient.baselineCr && !patient.baselineEGFR)) return null
    const ageYears = patient.dob ? ageInYears(patient.dob, new Date().toISOString().slice(0, 10)) : null
    return assessCkdMbd(entries, ageYears, activeMedNames, {
      caLowMgDl: settings.ckdMbdCaLow,
      caHighMgDl: settings.ckdMbdCaHigh,
      pthHighPgMl: settings.ckdMbdPthHigh,
      pthLowPgMl: settings.ckdMbdPthLow,
      vitDDeficientNgMl: settings.ckdMbdVitDDeficient,
      vitDInsufficientNgMl: settings.ckdMbdVitDInsufficient,
      bicarbLowMeqL: settings.ckdMbdBicarbLow,
      phosphate: {
        under1yMgDl: settings.phosphateUnder1y,
        age1to3MgDl: settings.phosphateAge1to3,
        age3to10MgDl: settings.phosphateAge3to10,
        age10to17MgDl: settings.phosphateAge10to17,
        adultMgDl: settings.phosphateAdult,
      },
    })
  }, [
    entries,
    isCkd,
    patient.baselineCr,
    patient.baselineEGFR,
    patient.dob,
    activeMedNames,
    settings.ckdMbdCaLow,
    settings.ckdMbdCaHigh,
    settings.ckdMbdPthHigh,
    settings.ckdMbdPthLow,
    settings.ckdMbdVitDDeficient,
    settings.ckdMbdVitDInsufficient,
    settings.ckdMbdBicarbLow,
    settings.phosphateUnder1y,
    settings.phosphateAge1to3,
    settings.phosphateAge3to10,
    settings.phosphateAge10to17,
    settings.phosphateAdult,
  ])

  const renalFailure = !!patient.baselineCr || !!patient.baselineEGFR

  const acidBase = useMemo(() => {
    if (!renalFailure) return null
    return assessAcidBase(entries, settings.acidosisPhThreshold, settings.acidosisHco3Threshold)
  }, [entries, renalFailure, settings.acidosisPhThreshold, settings.acidosisHco3Threshold])

  const ckdScreening = useMemo(() => {
    if (!renalFailure || !isCkd) return null
    return assessCkdScreening(entries)
  }, [entries, renalFailure, isCkd])

  const ckdBicarbProtocol = useMemo(() => {
    if (!renalFailure || !isCkd) return null
    return assessCkdBicarbProtocol(entries)
  }, [entries, renalFailure, isCkd])

  const tubularFunction = useMemo(() => {
    const ageMonths = patient.dob ? ageInMonths(patient.dob, new Date().toISOString().slice(0, 10)) : null
    return assessTubularFunction(entries, ageMonths)
  }, [entries, patient.dob])

  const tacrolimusLevels = useMemo(() => {
    if (!patient.transplantStatus) return []
    return entries
      .filter((e) => e.test === 'Tacrolimus (FK506) Level' && e.value != null)
      .sort((a, b) => b.date.localeCompare(a.date))
  }, [entries, patient.transplantStatus])

  const visibleEntries = useMemo(() => {
    if (activeCategory === 'All') return entries
    if (activeCategory === 'Other') return entries.filter((e) => !e.category)
    return entries.filter((e) => e.category === activeCategory)
  }, [entries, activeCategory])

  const testsForCategory = draft.category ? LAB_CATEGORY_TESTS[draft.category] ?? [] : []
  const isCulture = CULTURE_TESTS.has(draft.test)
  const draftTextOptions = textValueOptions(draft.test)

  return (
    <div>
      {anemiaAlert && (
        <div className="aki-banner aki-banner--warning">
          <strong>⚠ Severe anemia — Hb {anemiaAlert.value} {anemiaAlert.unit || 'g/dL'}</strong>
          <span className="patient-meta">
            Recorded {toShamsi(anemiaAlert.date)} — below your {settings.anemiaHbThreshold} g/dL alert threshold. Consider
            transfusion and evaluate cause.
          </span>
        </div>
      )}
      {patient.baselineCr && latestCreatinine?.value != null && (
        <div className={`aki-banner ${akiStage ? 'aki-banner--warning' : ''}`}>
          <strong>{akiStage ? `AKI Stage ${akiStage} (KDIGO)` : 'No AKI by creatinine criteria'}</strong>
          <span className="patient-meta">
            Baseline {patient.baselineCr} → {latestCreatinine.value} mg/dL ({toShamsi(latestCreatinine.date)})
          </span>
        </div>
      )}
      {obstructiveCrTrend && (
        <div className={`aki-banner ${obstructiveCrTrend.trend !== 'falling' ? 'aki-banner--warning' : ''}`}>
          <strong>
            {obstructiveCrTrend.trend === 'rising'
              ? '⚠ VUR/PUV/urinary obstruction — Cr rising'
              : obstructiveCrTrend.trend === 'flat'
                ? '⚠ VUR/PUV/urinary obstruction — Cr unchanged'
                : 'VUR/PUV/urinary obstruction — Cr improving'}
          </strong>
          <span className="patient-meta">
            {obstructiveCrTrend.previousValue} → {obstructiveCrTrend.latestValue} mg/dL ({toShamsi(obstructiveCrTrend.latestDate)}, vs.{' '}
            {obstructiveCrTrend.previousLabel === 'baseline' ? 'baseline' : toShamsi(obstructiveCrTrend.previousDate!)})
          </span>
          <span className="patient-meta">
            {obstructiveCrTrend.trend === 'rising'
              ? 'Rising Cr in VUR/PUV/obstruction — place or fix a Foley catheter to relieve the obstruction, then follow the Cr trend.'
              : obstructiveCrTrend.trend === 'falling'
                ? 'Cr trending down — favorable prognosis (injury likely reversible).'
                : 'Cr stuck at this level instead of improving — concerning for permanent renal damage.'}
          </span>
        </div>
      )}
      {proteinuriaStatus && (
        <div className={`aki-banner ${proteinuriaStatus.cls !== 'normal' ? 'aki-banner--warning' : ''}`}>
          <strong>{proteinuriaStatus.label}</strong>
          <span className="patient-meta">Based on Urine Protein/Creatinine Ratio entries</span>
        </div>
      )}
      {nephriticWorkup && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">Nephritic syndrome workup</h2>
          </div>
          <p className="patient-meta">
            Hematuria detected ({nephriticWorkup.hematuriaSource}: {nephriticWorkup.hematuriaDisplay}). Nephritic
            syndrome is defined by hematuria + hypertension — confirm BP
            {patient.vsBP ? ` (recorded: ${patient.vsBP})` : ''} is elevated for age.
          </p>
          <ul className="study-link-list">
            <li>
              {nephriticWorkup.dysmorphicRbc
                ? `Dysmorphic RBC checked: ${nephriticWorkup.dysmorphicRbc.valueText ?? nephriticWorkup.dysmorphicRbc.value}`
                : 'Confirm glomerular origin — check urine dysmorphic RBC / RBC casts'}
            </li>
            <li className={nephriticWorkup.psgnLikely ? 'value-abnormal' : undefined}>
              {nephriticWorkup.aso || nephriticWorkup.c3
                ? `ASO ${nephriticWorkup.aso?.value ?? '—'}, C3 ${nephriticWorkup.c3?.value ?? '—'}${
                    nephriticWorkup.psgnLikely ? ' — pattern consistent with PSGN' : ''
                  }`
                : 'Suspect PSGN? Check ASO + C3 — low C3 with high ASO is diagnostic'}
            </li>
            <li className={nephriticWorkup.lupusLikely ? 'value-abnormal' : undefined}>
              {nephriticWorkup.ana || nephriticWorkup.antiDsDna || nephriticWorkup.c4
                ? `ANA ${nephriticWorkup.ana?.valueText ?? '—'}, Anti-dsDNA ${nephriticWorkup.antiDsDna?.valueText ?? '—'}, C4 ${
                    nephriticWorkup.c4?.value ?? '—'
                  }${nephriticWorkup.lupusLikely ? ' — consider lupus nephritis' : ''}`
                : 'If complement stays low beyond 8 weeks, or lupus features: check complement (C3/C4), ANA, Anti-dsDNA'}
            </li>
            <li>
              {nephriticWorkup.pAnca || nephriticWorkup.cAnca
                ? `P-ANCA ${nephriticWorkup.pAnca?.valueText ?? '—'}, C-ANCA ${nephriticWorkup.cAnca?.valueText ?? '—'}`
                : 'If complement is normal, or systemic/vasculitic features: check P-ANCA, C-ANCA'}
            </li>
          </ul>
        </div>
      )}
      {husWorkup && (
        <div className="aki-banner aki-banner--warning">
          <strong>⚠ HUS — hemolysis labs not yet checked{patient.doa ? ' this admission' : ''}</strong>
          <span className="patient-meta">LDH and uric acid track ongoing hemolysis/cell turnover in HUS — easy to forget once attention shifts to AKI and fluid management.</span>
          <ul className="study-link-list" style={{ marginTop: 8 }}>
            {husWorkup.missingLdh && <li className="value-abnormal">LDH not checked{patient.doa ? ' since admission' : ''}</li>}
            {husWorkup.missingUricAcid && <li className="value-abnormal">Uric acid not checked{patient.doa ? ' since admission' : ''}</li>}
          </ul>
        </div>
      )}
      {patientHasHus(patient) && (
        <div className="aki-banner aki-banner--warning">
          <strong>⚠ HUS — do not give tranexamic acid for bleeding</strong>
          <span className="patient-meta">
            HUS is a thrombotic microangiopathy — antifibrinolytics like tranexamic acid block clot breakdown and
            can worsen microthrombosis. For bleeding (e.g. epistaxis), use platelet concentrate and FFP first;
            if still uncontrolled, pack with epinephrine.
          </span>
        </div>
      )}
      {husActivity && (
        <div className={`aki-banner ${husActivity.active ? 'aki-banner--warning' : ''}`}>
          <strong>
            HUS disease activity:{' '}
            {husActivity.active == null
              ? 'Unknown — no LDH on file'
              : husActivity.active
                ? '⚠ Active (LDH elevated)'
                : 'Inactive (LDH normalized)'}
          </strong>
          <span className="patient-meta">
            {husActivity.ldh
              ? `LDH ${husActivity.ldh.value} U/L (${toShamsi(husActivity.ldh.date)}) vs. upper limit ${settings.husLdhUpperLimit} U/L`
              : 'No LDH recorded yet — order one to assess disease activity.'}
          </span>
          {husActivity.platelets && (
            <span className="patient-meta">
              Platelets {husActivity.platelets.value} ({toShamsi(husActivity.platelets.date)})
              {husActivity.previousPlatelets != null &&
                husActivity.platelets.value != null &&
                husActivity.previousPlatelets.value != null &&
                ` — ${
                  husActivity.platelets.value > husActivity.previousPlatelets.value
                    ? 'rising'
                    : husActivity.platelets.value < husActivity.previousPlatelets.value
                      ? 'falling'
                      : 'unchanged'
                } from ${husActivity.previousPlatelets.value} (${toShamsi(husActivity.previousPlatelets.date)})`}
            </span>
          )}
        </div>
      )}
      {tubularFunction && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">Tubular function tests</h2>
          </div>
          <ul className="study-link-list">
            {tubularFunction.feHco3 && (
              <li>
                FeHCO3 ({toShamsi(tubularFunction.feHco3.date)}): {tubularFunction.feHco3.value.toFixed(1)}% —{' '}
                {tubularFunction.feHco3.interpretation === 'proximal-RTA-pattern'
                  ? 'elevated, proximal (type 2) RTA pattern'
                  : tubularFunction.feHco3.interpretation === 'normal-or-distal-RTA'
                    ? 'normal / consistent with distal (type 1) RTA'
                    : 'indeterminate'}
              </li>
            )}
            {tubularFunction.uag && (
              <li>
                Urine anion gap ({toShamsi(tubularFunction.uag.date)}): {tubularFunction.uag.value.toFixed(0)} mEq/L —{' '}
                {tubularFunction.uag.interpretation === 'positive-impaired-acidification'
                  ? 'positive, suggests impaired distal urinary acidification'
                  : tubularFunction.uag.interpretation === 'negative-extrarenal-cause'
                    ? 'negative, suggests an extrarenal cause (e.g. diarrhea) with appropriate NH4+ excretion'
                    : 'indeterminate'}
              </li>
            )}
            {tubularFunction.trp && (
              <li>
                TRP — tubular reabsorption of phosphate ({toShamsi(tubularFunction.trp.date)}): {tubularFunction.trp.value.toFixed(0)}%
              </li>
            )}
            {tubularFunction.caCrRatio && (
              <li className={tubularFunction.caCrRatio.hypercalciuric ? 'value-abnormal' : undefined}>
                Urine Ca/Cr ratio ({toShamsi(tubularFunction.caCrRatio.date)}): {tubularFunction.caCrRatio.value.toFixed(2)} mg/mg
                (age-adjusted upper limit {tubularFunction.caCrRatio.upperLimit})
                {tubularFunction.caCrRatio.hypercalciuric ? ' — hypercalciuria' : ''}
              </li>
            )}
          </ul>
          {tubularFunction.rtaHints.length > 0 && (
            <ul className="study-link-list" style={{ marginTop: 8 }}>
              {tubularFunction.rtaHints.map((h) => (
                <li key={h.key} className="value-abnormal">
                  {h.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {acidBase && (
        <div className={`aki-banner ${acidBase.needsBicarbTherapy ? 'aki-banner--warning' : ''}`}>
          <strong>
            {acidBase.needsBicarbTherapy
              ? '⚠ Severe metabolic acidosis — start bicarbonate therapy'
              : 'Renal failure — check VBG (pH, HCO3) regularly'}
          </strong>
          <span className="patient-meta">
            {acidBase.ph?.value != null || acidBase.hco3?.value != null
              ? `Latest VBG: pH ${acidBase.ph?.value ?? '—'}, HCO3 ${acidBase.hco3?.value ?? '—'} mEq/L (normal ≥ ${NORMAL_HCO3_MEQ_L})`
              : 'No VBG recorded yet — order one to assess acid-base status.'}
          </span>
          {acidBase.needsBicarbTherapy && (
            <span className="patient-meta">
              pH below {settings.acidosisPhThreshold} with HCO3 below {settings.acidosisHco3Threshold} mEq/L — give
              sodium bicarbonate (IV or oral NaHCO3) toward the normal of {NORMAL_HCO3_MEQ_L} mEq/L.
            </span>
          )}
        </div>
      )}
      {ckdBicarbProtocol && ckdBicarbProtocol.status !== 'no-data' && (
        <div className={`aki-banner ${ckdBicarbProtocol.status !== 'at-goal' ? 'aki-banner--warning' : ''}`}>
          <strong>
            {ckdBicarbProtocol.status === 'at-goal' &&
              `Bicarbonate at goal (${ckdBicarbProtocol.latest?.value} mEq/L, ≥ ${CKD_BICARB_TARGET_MEQ_L})`}
            {ckdBicarbProtocol.status === 'below-goal-recent' &&
              `Bicarbonate below goal (${ckdBicarbProtocol.latest?.value} mEq/L) — recheck VBG in 48h`}
            {ckdBicarbProtocol.status === 'below-goal-recheck-due' &&
              `⚠ Recheck VBG now — still below goal (${ckdBicarbProtocol.latest?.value} mEq/L, ${ckdBicarbProtocol.daysSinceLatest}d since last check)`}
            {ckdBicarbProtocol.status === 'below-goal-after-recheck' && '⚠ Still below goal after 48h recheck — increase Na bicarbonate'}
          </strong>
          <span className="patient-meta">
            CKD bicarbonate protocol: target ≥ {CKD_BICARB_TARGET_MEQ_L} mEq/L. Recheck VBG 48h after any below-goal result.
            {ckdBicarbProtocol.status === 'below-goal-after-recheck' && ` ${CKD_BICARB_ESCALATED_DOSE}.`}
          </span>
        </div>
      )}
      {ckdMbd && (
        <div className={`aki-banner ${ckdMbd.flags.length > 0 ? 'aki-banner--warning' : ''}`}>
          <strong>CKD-MBD: {ckdMbd.flags.length > 0 ? `${ckdMbd.flags.length} item${ckdMbd.flags.length === 1 ? '' : 's'} to address` : 'No action flagged'}</strong>
          <span className="patient-meta">
            {[
              ckdMbd.correctedCa != null ? `Ca ${ckdMbd.correctedCa.toFixed(1)}` : null,
              ckdMbd.phosphate?.value != null ? `Phos ${ckdMbd.phosphate.value}` : null,
              ckdMbd.pth?.value != null ? `PTH ${ckdMbd.pth.value}` : null,
              ckdMbd.vitD?.value != null ? `25-OH Vit D ${ckdMbd.vitD.value}` : null,
              ckdMbd.alkPhos?.value != null ? `Alk Phos ${ckdMbd.alkPhos.value}` : null,
              ckdMbd.bicarb?.value != null ? `HCO3 ${ckdMbd.bicarb.value}` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {ckdMbd.flags.length > 0 && (
            <ul className="study-link-list" style={{ marginTop: 8 }}>
              {ckdMbd.flags.map((f) => (
                <li key={f.key} className="value-abnormal">
                  {f.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {ckdScreening && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">CKD periodic screening</h2>
          </div>
          <p className="patient-meta">Required labs for a CKD patient — order any not yet checked.</p>
          <ul className="study-link-list">
            <li className={ckdScreening.anemiaMissing.length > 0 ? 'value-abnormal' : undefined}>
              Anemia workup (Ferritin, Serum Iron, TIBC):{' '}
              {ckdScreening.anemiaMissing.length > 0 ? `missing ${ckdScreening.anemiaMissing.join(', ')}` : 'complete'}
            </li>
            <li className={ckdScreening.mbdMissing.length > 0 ? 'value-abnormal' : undefined}>
              CKD-MBD workup (PTH, Alkaline Phosphatase, Vitamin D, Calcium, Phosphorus, Albumin):{' '}
              {ckdScreening.mbdMissing.length > 0 ? `missing ${ckdScreening.mbdMissing.join(', ')}` : 'complete'}
            </li>
          </ul>
        </div>
      )}
      {patient.transplantStatus && (
        <div className="dash-card">
          <div className="dash-card-header">
            <h2 className="dash-card-title">Tacrolimus (FK506) level trend</h2>
          </div>
          {tacrolimusLevels.length === 0 ? (
            <p className="empty-state">No Tacrolimus level recorded yet — add it under the Transplant category below.</p>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Level</th>
                </tr>
              </thead>
              <tbody>
                {tacrolimusLevels.map((e) => (
                  <tr key={e.id}>
                    <td>{toShamsi(e.date)}</td>
                    <td>
                      {e.value} {e.unit || 'ng/mL'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      <datalist id="lab-test-options">
        {COMMON_LAB_TESTS.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
      <VoiceLabEntry patientId={patientId} entries={entries} onSaved={(saved) => setEntries((prev) => [...saved.slice().reverse(), ...prev])} />
      <form onSubmit={(e) => void handleAdd(e)}>
        <div className="lab-form">
          <input
            type="date"
            value={draft.date}
            onChange={(e) => setDraft({ ...draft, date: e.target.value || new Date().toISOString().slice(0, 10) })}
            required
          />
          <select
            value={draft.category}
            onChange={(e) => {
              setDraft({ ...draft, category: e.target.value, test: '' })
              setCustomTest(false)
            }}
          >
            <option value="">All categories</option>
            {LAB_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          {draft.category && !customTest ? (
            <select
              value={draft.test}
              onChange={(e) => {
                if (e.target.value === CUSTOM_TEST) {
                  setCustomTest(true)
                  setDraft({ ...draft, test: '' })
                } else {
                  setDraft({ ...draft, test: e.target.value })
                }
              }}
              required
            >
              <option value="">Select test</option>
              {testsForCategory.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
              <option value={CUSTOM_TEST}>Other (type manually)…</option>
            </select>
          ) : (
            <input
              placeholder="Test"
              list="lab-test-options"
              value={draft.test}
              onChange={(e) => setDraft({ ...draft, test: e.target.value })}
              required
            />
          )}
          {!isCulture &&
            (draftTextOptions ? (
              <select value={draft.valueText} onChange={(e) => setDraft({ ...draft, valueText: e.target.value })}>
                <option value="">Value</option>
                {draftTextOptions.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            ) : (
              <input
                placeholder="Value"
                type="number"
                step="any"
                value={draft.value}
                onChange={(e) => setDraft({ ...draft, value: e.target.value })}
              />
            ))}
          {!isCulture && (
            <input placeholder="Unit" value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
          )}
          {!isCulture && (
            <input placeholder="Reference range" value={draft.ref} onChange={(e) => setDraft({ ...draft, ref: e.target.value })} />
          )}
          <input placeholder="Comment" value={draft.comment} onChange={(e) => setDraft({ ...draft, comment: e.target.value })} />
          {!isCulture && (
            <button type="submit" disabled={submitting}>
              Add
            </button>
          )}
        </div>

        {isCulture && (
          <fieldset className="micro-fieldset">
            <legend>Culture result</legend>
            <div className="field-grid">
              <label>
                Organism
                <input
                  value={micro.organism}
                  onChange={(e) => setMicro({ ...micro, organism: e.target.value })}
                  placeholder="e.g. E. coli, or 'No growth'"
                  required
                />
              </label>
              <label>
                Colony count
                <input
                  value={micro.colonyCount}
                  onChange={(e) => setMicro({ ...micro, colonyCount: e.target.value })}
                  placeholder="e.g. >100,000 CFU/mL"
                />
              </label>
              <label>
                Collection method
                <select value={micro.collectionMethod} onChange={(e) => setMicro({ ...micro, collectionMethod: e.target.value })}>
                  <option value="">—</option>
                  {COLLECTION_METHODS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={micro.onAntibiotics}
                onChange={(e) => setMicro({ ...micro, onAntibiotics: e.target.checked })}
              />
              On antibiotics at time of collection
            </label>

            <div className="susceptibility-list">
              <span className="calc-label">Antibiotic susceptibilities</span>
              {micro.susceptibilities.map((s, i) => (
                <div key={i} className="susceptibility-row">
                  <input
                    placeholder="Antibiotic"
                    value={s.antibiotic}
                    onChange={(e) => updateSusceptibility(i, { antibiotic: e.target.value })}
                  />
                  <select value={s.result} onChange={(e) => updateSusceptibility(i, { result: e.target.value as MicroSusceptibility['result'] })}>
                    {SUSCEPTIBILITY_RESULTS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button type="button" className="link-button" onClick={() => removeSusceptibilityRow(i)}>
                    Remove
                  </button>
                </div>
              ))}
              <button type="button" className="button-secondary" onClick={addSusceptibilityRow}>
                + Add antibiotic
              </button>
            </div>

            <div className="form-actions">
              <button type="submit" disabled={submitting}>
                Add culture result
              </button>
            </div>
          </fieldset>
        )}
      </form>

      {error && <p className="form-error">{error}</p>}
      {loading ? (
        <NephronLoader compact />
      ) : entries.length === 0 ? (
        <p className="empty-state">No labs recorded yet.</p>
      ) : (
        <>
          <div className="category-pills">
            <button
              type="button"
              className={`category-pill ${activeCategory === 'All' ? 'active' : ''}`}
              onClick={() => setActiveCategory('All')}
            >
              All ({entries.length})
            </button>
            {presentCategories.map((c) => (
              <button
                key={c}
                type="button"
                className={`category-pill ${activeCategory === c ? 'active' : ''}`}
                onClick={() => setActiveCategory(c)}
              >
                {c} ({entries.filter((e) => e.category === c).length})
              </button>
            ))}
            {uncategorizedCount && (
              <button
                type="button"
                className={`category-pill ${activeCategory === 'Other' ? 'active' : ''}`}
                onClick={() => setActiveCategory('Other')}
              >
                Other
              </button>
            )}
          </div>

          <LabInterpretCard patient={patient} entries={entries} heightCm={kbHeight} weightKg={kbWeight} />

          <table className="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Category</th>
                <th>Test</th>
                <th>Value</th>
                <th>Unit</th>
                <th>Ref range</th>
                <th>Comment</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visibleEntries.map((e) => {
                const ageAtLab = patient.dob ? ageInYears(patient.dob, e.date) : null
                const autoRange = !e.ref ? getLabReferenceRange(e.test, ageAtLab) : null
                const tsat =
                  e.test === 'Iron' && e.value != null && tibcByDate.has(e.date)
                    ? transferrinSaturation(e.value, tibcByDate.get(e.date)!)
                    : null
                const feNaVal =
                  e.test === 'Urine Sodium' &&
                  e.value != null &&
                  sodiumByDate.has(e.date) &&
                  creatinineByDate.has(e.date) &&
                  urineCreatinineByDate.has(e.date)
                    ? feNa(e.value, creatinineByDate.get(e.date)!, sodiumByDate.get(e.date)!, urineCreatinineByDate.get(e.date)!)
                    : null
                const feUreaVal =
                  e.test === 'Urine Urea Nitrogen' &&
                  e.value != null &&
                  bunByDate.has(e.date) &&
                  creatinineByDate.has(e.date) &&
                  urineCreatinineByDate.has(e.date)
                    ? feUrea(e.value, creatinineByDate.get(e.date)!, bunByDate.get(e.date)!, urineCreatinineByDate.get(e.date)!)
                    : null
                const upcClass =
                  e.test === 'Urine Protein/Creatinine Ratio' && e.value != null ? classifyUpcRatio(e.value) : null
                const orthostatic =
                  e.test === 'Urine Pro/Cr - Random' && e.value != null && firstMorningUpcByDate.has(e.date)
                    ? firstMorningUpcByDate.get(e.date)! < 0.2 && e.value >= 0.2
                    : null
                const abnormal =
                  isAbnormal(e.value, e.ref) ||
                  (!!e.valueText && e.valueText !== 'Negative') ||
                  (!!e.microDetails?.organism && isPositiveCulture(e.microDetails.organism)) ||
                  (tsat != null && tsat < 20) ||
                  (upcClass != null && upcClass !== 'normal') ||
                  (e.test === 'Hemoglobin' && e.value != null && e.value < settings.anemiaHbThreshold) ||
                  isOutsideLabReferenceRange(e.test, e.value, ageAtLab, e.unit)
                return (
                  <tr key={e.id} className={abnormal ? 'row-abnormal' : ''}>
                    <td>
                      {toShamsi(e.date)}
                      {pending.has(e.id) && <PendingSyncChip />}
                    </td>
                    <td>{e.category}</td>
                    <td>{e.test}</td>
                    <td className={abnormal ? 'value-abnormal' : ''}>
                      {e.microDetails ? (
                        <div className="micro-summary">
                          <strong>{e.microDetails.organism}</strong>
                          {e.microDetails.colonyCount && <div className="patient-meta">{e.microDetails.colonyCount}</div>}
                          {e.microDetails.collectionMethod && (
                            <div className="patient-meta">{e.microDetails.collectionMethod}</div>
                          )}
                          {e.microDetails.onAntibiotics && <div className="patient-meta">On antibiotics at collection</div>}
                          {e.microDetails.susceptibilities.length > 0 && (
                            <div className="micro-susceptibilities">
                              {e.microDetails.susceptibilities.map((s, i) => (
                                <span
                                  key={i}
                                  className={`status-badge status-badge--renal-${
                                    s.result === 'S' ? 'no' : s.result === 'I' ? 'review' : 'yes'
                                  }`}
                                >
                                  {s.antibiotic} {s.result}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          {e.valueText ?? e.value ?? ''}
                          <EgfrUnderCr entry={e} patient={patient} heightCm={kbHeight} />
                          {e.test === 'Calcium' &&
                            e.value != null &&
                            albuminByDate.has(e.date) && (
                              <div className="patient-meta">
                                Corrected: {correctedCalcium(e.value, albuminByDate.get(e.date)!).toFixed(2)} mg/dL
                              </div>
                            )}
                          {tsat != null && (
                            <div className={tsat < 20 ? 'value-abnormal' : 'patient-meta'}>
                              TSAT: {tsat.toFixed(1)}%{tsat < 20 ? ' — consider iron' : ''}
                            </div>
                          )}
                          {feNaVal != null && (
                            <div className="patient-meta">
                              FeNa: {feNaVal.toFixed(2)}% ({feNaVal < 1 ? 'prerenal' : feNaVal > 2 ? 'intrinsic' : 'indeterminate'})
                            </div>
                          )}
                          {feUreaVal != null && (
                            <div className="patient-meta">
                              FeUrea: {feUreaVal.toFixed(1)}% (
                              {feUreaVal < 35 ? 'prerenal' : feUreaVal > 50 ? 'intrinsic' : 'indeterminate'})
                            </div>
                          )}
                          {upcClass != null && (
                            <div className={upcClass !== 'normal' ? 'value-abnormal' : 'patient-meta'}>
                              {PROTEINURIA_CLASS_LABEL[upcClass]}
                            </div>
                          )}
                          {orthostatic != null && (
                            <div className="patient-meta">
                              {orthostatic
                                ? 'First-morning normal, random elevated — orthostatic pattern'
                                : 'First-morning also elevated — not orthostatic'}
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td>{e.unit}</td>
                    <td>
                      {e.ref || (
                        autoRange && (
                          <span className="patient-meta">{formatLabReferenceRange(autoRange)} (auto, verify vs. your lab)</span>
                        )
                      )}
                    </td>
                    <td>{e.comment}</td>
                    <td>
                      <button className="link-button" onClick={() => void handleDelete(e.id)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}
    </div>
  )
}
