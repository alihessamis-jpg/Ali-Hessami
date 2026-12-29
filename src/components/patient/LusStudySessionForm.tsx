import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { HdRescanTimer, LusLungMap, LusStepHeader, type WizardStep } from './LusBedside'
import { LusEligibilityQuiz, OneByOneQuiz, type OneByOneQuestion } from './LusOneByOne'
import { nextTimePoint } from '../../lib/lusSchedule'
import { buildLabel, forceAppUpdate } from '../../lib/appUpdate'
import { clearLusDraft, isDraftStale, loadLusDraft, lusDraftKey, saveLusDraft } from '../../lib/lusDraftStore'
import {
  deriveLusSessionFields,
  suggestLusGuidedDecision,
  EMPTY_LUS_ZONES,
  weightDeviationPct,
  ivcCollapsibilityPct,
  urrPct,
  spKtVDaugirdas,
  lusIvcAgreement,
  LUS_IVC_AGREEMENT_LABELS,
  bpIndex,
  newTargetWeight,
  bpGatePassed,
  STUDY_DAYS,
  isLongInterdialyticInterval,
  primaryAnalysisExclusions,
  PRIMARY_EXCLUSION_LABELS,
  suggestedDryWeightStepKg,
} from '../../lib/lusStudy'
import {
  LUS_ANTIHYPERTENSIVE_DRUGS,
  LUS_COINTERVENTIONS,
  LUS_DOSE_FREQUENCIES,
  LUS_DOSE_UNITS,
  LUS_INCLUSION_CRITERIA,
  regimenChanged,
} from '../../lib/lusStudyEnrollment'
import { formatAge, yearsSince } from '../../lib/patientAge'
import { ageInMonths, ageInYears, heightForAgePercentile, normalizeSex, bp50thPercentileForAgeSex } from '../../lib/growth'
import type { LusStudySessionWithPatient } from '../../lib/api/lusStudy'
import type {
  InvestigatorVolumeAssessment,
  IvcImpression,
  LusGuidedDecision,
  LusImageQuality,
  AntihypertensiveEntry,
  LusStudyEnrollment,
  LusStudyEnrollmentDraft,
  LusStudyGroup,
  LusStudySessionDraft,
  LusZoneScores,
  PhysicianConfirmation,
  SafetyCheck,
} from '../../types/domain'

interface Props {
  // Enrollment of this patient (eligibility shown in step 1) and the protocol
  // days already completed (for the next time point in the summary).
  enrollment?: LusStudyEnrollment | null
  completedStudyDays?: number[]
  patientId: string
  // null = enrolled, awaiting allocation (day-1 baseline before the envelope)
  studyGroup: LusStudyGroup | null
  patientAge?: number | null
  patientSex?: string | null
  patientDob?: string | null
  underlyingDisease?: string | null
  dialysisStartDate?: string | null
  defaultHeightCm?: number | null
  defaultWeightKg?: number | null
  defaultTargetWeightKg?: number | null
  previousPostHdWeightKg?: number | null
  // regimen at the previous time point — prefilled and used to flag a change
  previousAntihypertensives?: AntihypertensiveEntry[] | null
  existing?: LusStudySessionWithPatient | null
  // Resolve to false when the server save failed (the on-device draft is kept).
  // keepOpen: a per-step save — store the session (create the first time,
  // update afterwards) but keep the form open on the next step.
  onSaved: (draft: LusStudySessionDraft, opts?: { keepOpen?: boolean }) => void | Promise<boolean | void>
  onCancel: () => void
  // Saves the eligibility answers to the patient's enrollment (one-by-one check)
  onSaveEnrollment?: (draft: LusStudyEnrollmentDraft) => Promise<boolean>
}

const today = () => new Date().toISOString().slice(0, 10)

const ZONE_ROWS = [1, 2, 3, 4, 5, 6] as const

const ZONE_OPTIONS = [
  { value: 0, label: '0 — No B-lines' },
  { value: 1, label: '1 — Isolated B-lines' },
  { value: 2, label: '2 — Confluent B-lines' },
  { value: 3, label: '3 — Consolidation' },
]

const INTRADIALYTIC_SYMPTOMS = [
  'Dizziness / light-headedness',
  'Nausea / vomiting',
  'Headache',
  'Abdominal pain',
  'Muscle cramp',
  'Restlessness / yawning',
  'Chest pain',
  'Seizure',
]

// Free-entry numeric/text fields added for the thesis protocol; kept in one
// record so each one doesn't need its own useState pair.
const COINTERVENTION_FA: Record<string, string> = {
  'Antihypertensive started / stopped / dose changed': 'داروی ضدفشار شروع / قطع / تغییر دوز شده؟',
  'Diuretic (furosemide) started / changed': 'diuretic (furosemide) شروع یا تغییر کرده؟',
  'ESA (erythropoietin) dose changed': 'دوز ESA (erythropoietin) تغییر کرده؟',
  'Dialysate Na or temperature changed': 'Na یا دمای dialysate تغییر کرده؟',
  'Session duration changed': 'مدت جلسه‌ی دیالیز تغییر کرده؟',
  'Sessions per week changed': 'تعداد جلسات در هفته تغییر کرده؟',
  'Dialyzer / modality changed (HD ↔ HDF)': 'dialyzer یا modality (HD ↔ HDF) عوض شده؟',
  'Diet / fluid-restriction counselling given': 'مشاوره‌ی رژیم / محدودیت مایعات داده شده؟',
  'Albumin or blood transfusion': 'Albumin یا ترانسفوزیون خون گرفته؟',
  'IV fluids or blood product outside dialysis': 'خارج از دیالیز IV fluid یا فرآورده‌ی خونی گرفته؟',
}

const EXTRA_TEXT_KEYS = [
  'studyDay',
  'lusOperator',
  'lusImageQuality',
  'postLusMinutesAfterHd',
  'preHdHeartRate',
  'preHdRespRate',
  'preHdSpo2',
  'postHdHeartRate',
  'postHdSpo2',
  'preIvcImpression',
  'postIvcImpression',
  'intradialyticNadirSbp',
  'intradialyticNadirDbp',
  'interdialyticHomeSbp',
  'interdialyticHomeDbp',
  'antihypertensiveCount',
  'antihypertensiveChangeNote',
  'plannedUfMl',
  'bloodFlowMlMin',
  'dialysateSodium',
  'dialysateTempC',
  'salineVolumeMl',
  'adverseEventNote',
  'labUreaPre',
  'labUreaPost',
  'labHb',
  'labAlbumin',
  'labSodium',
  'labPotassium',
  'labNtProbnp',
  'adjustmentStep',
  'interdialyticIntervalHours',
  'dialysisMachine',
  'dwDecidedBy',
  'blindedReader',
  'blindedPreLusTotal',
  'blindedPostLusTotal',
  'hdStartTime',
] as const
type ExtraTextKey = (typeof EXTRA_TEXT_KEYS)[number]
const EXTRA_TEXT_STRING_KEYS: ExtraTextKey[] = [
  'lusOperator',
  'lusImageQuality',
  'preIvcImpression',
  'postIvcImpression',
  'antihypertensiveChangeNote',
  'adverseEventNote',
  'dialysisMachine',
  'dwDecidedBy',
  'blindedReader',
  'hdStartTime',
]

const EXTRA_BOOL_KEYS = [
  'midWeekSession',
  'operatorBlinded',
  'preHdHepatomegaly',
  'antihypertensiveChanged',
  'hospitalization',
  'extraDialysisSession',
  'adjustmentImplemented',
  'currentRespInfection',
  'fever',
  'decisionMakerSawLus',
  'clipsSaved',
] as const
type ExtraBoolKey = (typeof EXTRA_BOOL_KEYS)[number]

const BP_CATEGORY_LABEL: Record<string, string> = {
  normal: 'Normal',
  elevated: 'Elevated',
  stage1: 'Stage 1 HTN',
  stage2: 'Stage 2 HTN',
}

function fmtIdx(r: { sbpIndex: number | null; dbpIndex: number | null; category: string | null }): string {
  if (r.sbpIndex == null && r.category == null) return '—'
  return `SBP index ${r.sbpIndex?.toFixed(2) ?? '—'} · DBP index ${r.dbpIndex?.toFixed(2) ?? '—'} · ${r.category ? BP_CATEGORY_LABEL[r.category] ?? r.category : '—'}`
}

const ADJUSTMENT_REASONS = ['LUS findings', 'IVC findings', 'Clinical signs', 'Blood pressure', 'Combination of findings', 'Other']

function toNum(v: string): number | null {
  return v === '' ? null : Number(v)
}

function zoneGrid(
  id: string,
  title: string,
  zones: LusZoneScores,
  onChange: (key: keyof LusZoneScores, value: number) => void
) {
  // One tap per zone (0-3) instead of a dropdown — usable with gel on the
  // gloves and the probe in the other hand.
  const zoneButtons = (key: keyof LusZoneScores) => (
    <div className="lus-zone-buttons" role="radiogroup" aria-label={String(key)}>
      {ZONE_OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={zones[key] === o.value}
          title={o.label}
          className={zones[key] === o.value ? 'lus-zone-btn lus-zone-btn--on' : 'lus-zone-btn'}
          onClick={() => onChange(key, o.value)}
        >
          {o.value}
        </button>
      ))}
    </div>
  )
  return (
    <div className="dash-card" id={id}>

      <div className="dash-card-header">
        <h3 className="dash-card-title">{title}</h3>
      </div>
      <LusLungMap zones={zones} onChange={onChange} />
      <div className="lus-lungs">
        {(['r', 'l'] as const).map((side) => {
          const keys = ZONE_ROWS.map((n) => `${side}${n}` as keyof LusZoneScores)
          const missing = keys.filter((k) => zones[k] == null)
          return (
            <div key={side} className="lus-lung">
              <div className="lus-lung-head">
                <strong>{side === 'r' ? 'Right lung' : 'Left lung'}</strong>
                {missing.length > 0 && missing.length < keys.length && (
                  <button type="button" className="lus-fill-zero" onClick={() => missing.forEach((k) => onChange(k, 0))}>
                    Rest = 0
                  </button>
                )}
              </div>
              {keys.map((k, i) => (
                <div key={k} className="lus-zone-row">
                  <span className="lus-zone-label">{`${side.toUpperCase()}${i + 1}`}</span>
                  {zoneButtons(k)}
                </div>
              ))}
            </div>
          )
        })}
      </div>
      <p className="patient-meta">{ZONE_OPTIONS.map((o) => o.label).join(' · ')}</p>
    </div>
  )
}

export function LusStudySessionForm({
  patientId,
  studyGroup,
  patientAge,
  patientSex,
  patientDob,
  underlyingDisease,
  dialysisStartDate,
  defaultHeightCm,
  defaultWeightKg,
  defaultTargetWeightKg,
  previousPostHdWeightKg,
  previousAntihypertensives,
  existing,
  enrollment,
  completedStudyDays,
  onSaved,
  onCancel,
  onSaveEnrollment,
}: Props) {
  const dialysisDuration = formatAge(yearsSince(dialysisStartDate))
  const patientSummary = [
    formatAge(patientAge) && `Age: ${formatAge(patientAge)}`,
    underlyingDisease && `Underlying cause: ${underlyingDisease}`,
    dialysisDuration && `On dialysis: ${dialysisDuration}`,
  ]
    .filter(Boolean)
    .join(' · ')
  // The on-device draft key follows the stored session: once a per-step save
  // creates the session, the draft moves to that session's key.
  const [draftKey, setDraftKey] = useState(() => lusDraftKey(patientId, existing?.id))
  useEffect(() => {
    const k = lusDraftKey(patientId, existing?.id)
    if (k !== draftKey) {
      clearLusDraft(draftKey)
      setDraftKey(k)
    }
  }, [patientId, existing?.id, draftKey])
  // An on-device draft older than the server copy (a correction made elsewhere)
  // is dropped, so the newer server data is shown instead of the stale draft.
  const [droppedStaleDraft] = useState(() => {
    const d = loadLusDraft<Partial<LusStudySessionWithPatient>>(draftKey)
    if (d && isDraftStale(d.savedAt, existing?.updatedAt)) {
      clearLusDraft(draftKey)
      return true
    }
    return false
  })
  const [restored] = useState(() => loadLusDraft<Partial<LusStudySessionWithPatient>>(draftKey))
  const init = (restored?.draft ?? existing) as Partial<LusStudySessionWithPatient> | null | undefined
  const dirtyRef = useRef(false)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const [savedAt, setSavedAt] = useState<string | null>(null)

  const [sessionDate, setSessionDate] = useState(init?.sessionDate ?? today())
  const [heightCm, setHeightCm] = useState(String(init?.heightCm ?? defaultHeightCm ?? ''))
  const [preHdWeightKg, setPreHdWeightKg] = useState(String(init?.preHdWeightKg ?? defaultWeightKg ?? ''))
  const [targetWeightKg, setTargetWeightKg] = useState(String(init?.targetWeightKg ?? defaultTargetWeightKg ?? ''))
  const [preHdEdema, setPreHdEdema] = useState(!!init?.preHdEdema)
  const [preHdDyspnea, setPreHdDyspnea] = useState(!!init?.preHdDyspnea)
  const [preHdCrackles, setPreHdCrackles] = useState(!!init?.preHdCrackles)
  const [preLus, setPreLus] = useState<LusZoneScores>(init?.preLus ?? { ...EMPTY_LUS_ZONES })
  const [preIvcMaxMm, setPreIvcMaxMm] = useState(String(init?.preIvcMaxMm ?? ''))
  const [preIvcMinMm, setPreIvcMinMm] = useState(String(init?.preIvcMinMm ?? ''))
  const [preIvcRespVariationPct, setPreIvcRespVariationPct] = useState(String(init?.preIvcRespVariationPct ?? ''))
  const [preHdSbp, setPreHdSbp] = useState(String(init?.preHdSbp ?? ''))
  const [preHdDbp, setPreHdDbp] = useState(String(init?.preHdDbp ?? ''))
  const [residualUrineOutputMl, setResidualUrineOutputMl] = useState(String(init?.residualUrineOutputMl ?? ''))

  const [showPostHd, setShowPostHd] = useState(!!init?.postHdWeightKg)
  const [dialysisDurationHours, setDialysisDurationHours] = useState(String(init?.dialysisDurationHours ?? ''))
  const [ufVolumeMl, setUfVolumeMl] = useState(String(init?.ufVolumeMl ?? ''))
  const [previousPostHdWeightKgInput, setPreviousPostHdWeightKgInput] = useState(
    String(init?.previousPostHdWeightKg ?? previousPostHdWeightKg ?? '')
  )
  const [intradialyticHypotension, setIntradialyticHypotension] = useState(!!init?.intradialyticHypotension)
  const [intradialyticMuscleCramp, setIntradialyticMuscleCramp] = useState(!!init?.intradialyticMuscleCramp)
  const [salineBolusRequired, setSalineBolusRequired] = useState(!!init?.salineBolusRequired)
  const [ufInterruption, setUfInterruption] = useState(!!init?.ufInterruption)
  const [earlyTermination, setEarlyTermination] = useState(!!init?.earlyTermination)

  const [postHdWeightKg, setPostHdWeightKg] = useState(String(init?.postHdWeightKg ?? ''))
  const [postLus, setPostLus] = useState<LusZoneScores>(init?.postLus ?? { ...EMPTY_LUS_ZONES })
  const [postIvcMaxMm, setPostIvcMaxMm] = useState(String(init?.postIvcMaxMm ?? ''))
  const [postIvcMinMm, setPostIvcMinMm] = useState(String(init?.postIvcMinMm ?? ''))
  const [postIvcRespVariationPct, setPostIvcRespVariationPct] = useState(String(init?.postIvcRespVariationPct ?? ''))
  const [postHdSbp, setPostHdSbp] = useState(String(init?.postHdSbp ?? ''))
  const [postHdDbp, setPostHdDbp] = useState(String(init?.postHdDbp ?? ''))
  const [postHdEdema, setPostHdEdema] = useState(!!init?.postHdEdema)
  const [postHdDyspnea, setPostHdDyspnea] = useState(!!init?.postHdDyspnea)
  const [postHdCrackles, setPostHdCrackles] = useState(!!init?.postHdCrackles)
  const [investigatorVolumeAssessment, setInvestigatorVolumeAssessment] = useState<InvestigatorVolumeAssessment | ''>(
    init?.investigatorVolumeAssessment ?? ''
  )

  const [dryWeightReassessmentNeeded, setDryWeightReassessmentNeeded] = useState(!!init?.dryWeightReassessmentNeeded)
  const [lusGuidedDecision, setLusGuidedDecision] = useState<LusGuidedDecision | ''>(init?.lusGuidedDecision ?? '')
  const [dryWeightAdjustmentKg, setDryWeightAdjustmentKg] = useState(String(init?.dryWeightAdjustmentKg ?? ''))
  const [adjustmentReason, setAdjustmentReason] = useState<string[]>(init?.adjustmentReason ?? [])
  const [safetyCheck, setSafetyCheck] = useState<SafetyCheck | ''>(init?.safetyCheck ?? '')
  const [physicianConfirmation, setPhysicianConfirmation] = useState<PhysicianConfirmation | ''>(
    init?.physicianConfirmation ?? ''
  )
  const [notes, setNotes] = useState(init?.notes ?? '')

  const [extra, setExtra] = useState<Record<ExtraTextKey, string>>(() => {
    const src = (init ?? {}) as Record<string, unknown>
    const out = {} as Record<ExtraTextKey, string>
    for (const k of EXTRA_TEXT_KEYS) out[k] = src[k] == null ? '' : String(src[k])
    return out
  })
  const [flags, setFlags] = useState<Record<ExtraBoolKey, boolean>>(() => {
    const src = (init ?? {}) as Record<string, unknown>
    const out = {} as Record<ExtraBoolKey, boolean>
    for (const k of EXTRA_BOOL_KEYS) out[k] = !!src[k]
    return out
  })
  const [intradialyticSymptoms, setIntradialyticSymptoms] = useState<string[]>(init?.intradialyticSymptoms ?? [])
  const [cointerventions, setCointerventions] = useState<string[]>(init?.cointerventions ?? [])
  const [ahts, setAhts] = useState<AntihypertensiveEntry[]>(() => {
    const own = init?.antihypertensives
    if (own && own.length) return own
    return (previousAntihypertensives ?? []).map((x) => ({ ...x }))
  })
  const ahtList = ahts.filter((x) => x.drug.trim())
  const ahtChangedVsPrev =
    previousAntihypertensives != null && previousAntihypertensives.length + ahtList.length > 0
      ? regimenChanged(previousAntihypertensives, ahtList)
      : null
  // a regimen that differs from the previous time point is a co-intervention
  useEffect(() => {
    if (ahtChangedVsPrev === true && !flags.antihypertensiveChanged) setF('antihypertensiveChanged', true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ahtChangedVsPrev])
  const setAht = (i: number, patch: Partial<AntihypertensiveEntry>) => {
    markDirty()
    setAhts((prev) => prev.map((x, k) => (k === i ? { ...x, ...patch } : x)))
  }
  const setX = (k: ExtraTextKey, v: string) => setExtra((prev) => ({ ...prev, [k]: v }))
  const setF = (k: ExtraBoolKey, v: boolean) => setFlags((prev) => ({ ...prev, [k]: v }))
  const xNum = (k: ExtraTextKey) => toNum(extra[k])
  const numField = (k: ExtraTextKey, label: string) => (
    <label>
      {label}
      <input type="number" inputMode="decimal" step="any" value={extra[k]} onChange={(e) => setX(k, e.target.value)} />
    </label>
  )
  const boolField = (k: ExtraBoolKey, label: string) => (
    <label className="checkbox-label">
      <input type="checkbox" checked={flags[k]} onChange={(e) => setF(k, e.target.checked)} />
      {label}
    </label>
  )

  const computed = useMemo(
    () =>
      deriveLusSessionFields({
        heightCm: toNum(heightCm),
        preHdWeightKg: toNum(preHdWeightKg),
        targetWeightKg: toNum(targetWeightKg),
        postHdWeightKg: showPostHd ? toNum(postHdWeightKg) : null,
        previousPostHdWeightKg: toNum(previousPostHdWeightKgInput),
        ufVolumeMl: toNum(ufVolumeMl),
        dialysisDurationHours: toNum(dialysisDurationHours),
        preLus,
        postLus: showPostHd ? postLus : { ...EMPTY_LUS_ZONES },
        preIvcMaxMm: toNum(preIvcMaxMm),
        postIvcMaxMm: showPostHd ? toNum(postIvcMaxMm) : null,
        preIvcMinMm: toNum(preIvcMinMm),
        postIvcMinMm: showPostHd ? toNum(postIvcMinMm) : null,
        preIvcRespVariationPct: toNum(preIvcRespVariationPct),
        postIvcRespVariationPct: showPostHd ? toNum(postIvcRespVariationPct) : null,
      }),
    [
      heightCm,
      preHdWeightKg,
      targetWeightKg,
      postHdWeightKg,
      previousPostHdWeightKgInput,
      ufVolumeMl,
      dialysisDurationHours,
      preLus,
      postLus,
      preIvcMaxMm,
      postIvcMaxMm,
      preIvcMinMm,
      postIvcMinMm,
      preIvcRespVariationPct,
      postIvcRespVariationPct,
      showPostHd,
    ]
  )

  const gateSex = normalizeSex(patientSex)
  const gateAgeY = (patientDob ? ageInYears(patientDob, sessionDate) : null) ?? patientAge ?? null
  const bp50 = gateSex && gateAgeY != null ? bp50thPercentileForAgeSex(gateAgeY, gateSex) : null

  const suggestion = useMemo(
    () =>
      showPostHd && studyGroup === 'group2_lus_guided'
        ? suggestLusGuidedDecision({
            postLusTotal: computed.postLusTotal,
            postIvcMaxBsa: computed.postIvcMaxBsa,
            intradialyticHypotension,
            intradialyticMuscleCramp,
            investigatorVolumeAssessment: investigatorVolumeAssessment || null,
            respiratoryInfectionOrFever: flags.currentRespInfection || flags.fever,
            bpGatePassed: bpGatePassed(toNum(postHdSbp), toNum(postHdDbp), intradialyticHypotension, gateAgeY, gateSex),
            studyDay: toNum(extra.studyDay),
          })
        : null,
    [
      showPostHd,
      studyGroup,
      computed.postLusTotal,
      computed.postIvcMaxBsa,
      intradialyticHypotension,
      intradialyticMuscleCramp,
      investigatorVolumeAssessment,
      flags.currentRespInfection,
      flags.fever,
      postHdSbp,
      postHdDbp,
      gateAgeY,
      gateSex,
      extra.studyDay,
    ]
  )

  const derivedExtra = useMemo(() => {
    const sex = normalizeSex(patientSex)
    const ageY = (patientDob ? ageInYears(patientDob, sessionDate) : null) ?? patientAge ?? null
    const ageM = (patientDob ? ageInMonths(patientDob, sessionDate) : null) ?? (patientAge != null ? patientAge * 12 : null)
    const h = toNum(heightCm)
    const heightPct = h != null && ageM != null && sex ? heightForAgePercentile(h, ageM, sex) : null
    const target = toNum(targetWeightKg)
    const preCi = ivcCollapsibilityPct(toNum(preIvcMaxMm), toNum(preIvcMinMm))
    const postCi = ivcCollapsibilityPct(toNum(postIvcMaxMm), toNum(postIvcMinMm))
    const ureaPre = xNum('labUreaPre')
    const ureaPost = xNum('labUreaPost')
    const decision = (lusGuidedDecision || null) as LusGuidedDecision | null
    return {
      heightPct,
      preWeightDeviationPct: weightDeviationPct(toNum(preHdWeightKg), target),
      postWeightDeviationPct: showPostHd ? weightDeviationPct(toNum(postHdWeightKg), target) : null,
      interdialyticWeightGainPct:
        computed.interdialyticWeightGainKg != null && target ? (computed.interdialyticWeightGainKg / target) * 100 : null,
      preCi,
      postCi,
      preBp: bpIndex(toNum(preHdSbp), toNum(preHdDbp), ageY, sex, heightPct),
      postBp: showPostHd ? bpIndex(toNum(postHdSbp), toNum(postHdDbp), ageY, sex, heightPct) : bpIndex(null, null, null, null, null),
      preAgreement: lusIvcAgreement(computed.preLusTotal, (extra.preIvcImpression || null) as IvcImpression | null),
      postAgreement: showPostHd ? lusIvcAgreement(computed.postLusTotal, (extra.postIvcImpression || null) as IvcImpression | null) : null,
      urr: urrPct(ureaPre, ureaPost),
      ktv: spKtVDaugirdas(
        ureaPre,
        ureaPost,
        toNum(dialysisDurationHours),
        computed.weightLossKg,
        showPostHd ? toNum(postHdWeightKg) : null
      ),
      newTarget: showPostHd ? newTargetWeight(target, decision, toNum(dryWeightAdjustmentKg)) : null,
      stepKg: suggestedDryWeightStepKg(target),
      longInterval: isLongInterdialyticInterval(xNum('interdialyticIntervalHours')),
      exclusions: primaryAnalysisExclusions({
        currentRespInfection: flags.currentRespInfection,
        fever: flags.fever,
        lusImageQuality: extra.lusImageQuality || null,
        studyDay: xNum('studyDay'),
      }),
      bpGate: showPostHd ? bpGatePassed(toNum(postHdSbp), toNum(postHdDbp), intradialyticHypotension, ageY, sex) : null,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    patientSex,
    patientDob,
    patientAge,
    sessionDate,
    heightCm,
    targetWeightKg,
    preHdWeightKg,
    postHdWeightKg,
    showPostHd,
    computed,
    preIvcMaxMm,
    preIvcMinMm,
    postIvcMaxMm,
    postIvcMinMm,
    preHdSbp,
    preHdDbp,
    postHdSbp,
    postHdDbp,
    extra,
    flags,
    lusGuidedDecision,
    dryWeightAdjustmentKg,
    dialysisDurationHours,
    intradialyticHypotension,
  ])

  function toggleSymptom(sym: string) {
    setIntradialyticSymptoms((prev) => (prev.includes(sym) ? prev.filter((x) => x !== sym) : [...prev, sym]))
  }

  useEffect(() => {
    if (suggestion && !lusGuidedDecision) {
      setLusGuidedDecision(suggestion.decision === 'review' ? '' : suggestion.decision)
      setDryWeightReassessmentNeeded(suggestion.decision !== 'no_change')
      if ((suggestion.decision === 'decrease' || suggestion.decision === 'increase') && dryWeightAdjustmentKg === '') {
        const step = suggestedDryWeightStepKg(toNum(targetWeightKg))
        if (step != null) setDryWeightAdjustmentKg(String(step))
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestion?.decision])

  function toggleCointervention(item: string) {
    setCointerventions((prev) => (prev.includes(item) ? prev.filter((x) => x !== item) : [...prev, item]))
  }

  function toggleReason(reason: string) {
    setAdjustmentReason((prev) => (prev.includes(reason) ? prev.filter((r) => r !== reason) : [...prev, reason]))
  }

  function buildDraft(): LusStudySessionDraft {
    return {
      patientId,
      sessionDate,
      heightCm: toNum(heightCm),
      bsaM2: computed.bsaM2,
      preHdWeightKg: toNum(preHdWeightKg),
      targetWeightKg: toNum(targetWeightKg),
      preHdWeightAboveTargetKg: computed.preHdWeightAboveTargetKg,
      preHdEdema,
      preHdDyspnea,
      preHdCrackles,
      preLus,
      preLusTotal: computed.preLusTotal,
      preIvcMaxMm: toNum(preIvcMaxMm),
      preIvcMinMm: toNum(preIvcMinMm),
      preIvcRespVariationPct: toNum(preIvcRespVariationPct) ?? (derivedExtra.preCi != null ? Math.round(derivedExtra.preCi) : null),
      preIvcMaxBsa: computed.preIvcMaxBsa,
      preHdSbp: toNum(preHdSbp),
      preHdDbp: toNum(preHdDbp),
      residualUrineOutputMl: toNum(residualUrineOutputMl),
      dialysisDurationHours: toNum(dialysisDurationHours),
      ufVolumeMl: toNum(ufVolumeMl),
      ufRateMlKgH: computed.ufRateMlKgH,
      previousPostHdWeightKg: toNum(previousPostHdWeightKgInput),
      interdialyticWeightGainKg: computed.interdialyticWeightGainKg,
      intradialyticHypotension,
      intradialyticMuscleCramp,
      salineBolusRequired,
      ufInterruption,
      earlyTermination,
      postHdWeightKg: showPostHd ? toNum(postHdWeightKg) : null,
      weightLossKg: showPostHd ? computed.weightLossKg : null,
      weightLossPct: showPostHd ? computed.weightLossPct : null,
      postHdWeightVsDryKg: showPostHd ? computed.postHdWeightVsDryKg : null,
      postLus: showPostHd ? postLus : { ...EMPTY_LUS_ZONES },
      postLusTotal: showPostHd ? computed.postLusTotal : null,
      lusChange: showPostHd ? computed.lusChange : null,
      lusChangePct: showPostHd ? computed.lusChangePct : null,
      postIvcMaxMm: showPostHd ? toNum(postIvcMaxMm) : null,
      postIvcMinMm: showPostHd ? toNum(postIvcMinMm) : null,
      postIvcRespVariationPct: showPostHd
        ? toNum(postIvcRespVariationPct) ?? (derivedExtra.postCi != null ? Math.round(derivedExtra.postCi) : null)
        : null,
      postIvcMaxBsa: showPostHd ? computed.postIvcMaxBsa : null,
      ivcMaxChangeMm: showPostHd ? computed.ivcMaxChangeMm : null,
      ivcMinChangeMm: showPostHd ? computed.ivcMinChangeMm : null,
      ivcRespVariationChangePct: showPostHd ? computed.ivcRespVariationChangePct : null,
      postHdSbp: showPostHd ? toNum(postHdSbp) : null,
      postHdDbp: showPostHd ? toNum(postHdDbp) : null,
      postHdEdema: showPostHd ? postHdEdema : null,
      postHdDyspnea: showPostHd ? postHdDyspnea : null,
      postHdCrackles: showPostHd ? postHdCrackles : null,
      investigatorVolumeAssessment: showPostHd ? investigatorVolumeAssessment || null : null,
      dryWeightReassessmentNeeded: showPostHd ? dryWeightReassessmentNeeded : null,
      suggestedDecision: suggestion?.decision ?? null,
      lusGuidedDecision: showPostHd ? lusGuidedDecision || null : null,
      dryWeightAdjustmentKg: showPostHd ? toNum(dryWeightAdjustmentKg) : null,
      adjustmentReason: showPostHd ? adjustmentReason : [],
      safetyCheck: showPostHd ? safetyCheck || null : null,
      physicianConfirmation: showPostHd ? physicianConfirmation || null : null,
      notes: notes || null,

      // thesis protocol extras
      ...(() => {
        const o: Record<string, unknown> = {}
        for (const k of EXTRA_TEXT_KEYS) o[k] = EXTRA_TEXT_STRING_KEYS.includes(k) ? extra[k] || null : toNum(extra[k])
        for (const k of EXTRA_BOOL_KEYS) o[k] = flags[k]
        return o as Partial<LusStudySessionDraft>
      })(),
      intradialyticSymptoms,
      cointerventions,
      antihypertensives: ahtList,
      ...(ahtList.length > 0 ? { antihypertensiveCount: ahtList.length } : {}),
      longInterdialyticInterval: derivedExtra.longInterval,
      exclusionReasons: derivedExtra.exclusions,
      excludedFromPrimary: derivedExtra.exclusions.length > 0,
      preWeightDeviationPct: derivedExtra.preWeightDeviationPct,
      postWeightDeviationPct: derivedExtra.postWeightDeviationPct,
      interdialyticWeightGainPct: derivedExtra.interdialyticWeightGainPct,
      preSbpIndex: derivedExtra.preBp.sbpIndex,
      preDbpIndex: derivedExtra.preBp.dbpIndex,
      preBpCategory: derivedExtra.preBp.category,
      postSbpIndex: derivedExtra.postBp.sbpIndex,
      postDbpIndex: derivedExtra.postBp.dbpIndex,
      postBpCategory: derivedExtra.postBp.category,
      preLusIvcAgreement: derivedExtra.preAgreement,
      postLusIvcAgreement: derivedExtra.postAgreement,
      urrPct: derivedExtra.urr,
      spKtV: derivedExtra.ktv,
      newTargetWeightKg: derivedExtra.newTarget,
      bpGatePassed: derivedExtra.bpGate,
    }
  }

  // Autosave everything typed to this device (debounced) once the form has
  // been touched, so a Wi-Fi drop or a closed tab at the bedside loses nothing.
  useEffect(() => {
    if (!dirtyRef.current) return
    const t = window.setTimeout(() => saveLusDraft(draftKey, buildDraft()), 500)
    return () => window.clearTimeout(t)
  })

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (submitIntent === 'final' && toNum(postHdWeightKg) == null) {
      setMissingMsg('برای ذخیره‌ی کامل، وزن بعد از دیالیز لازم است (مرحله ۴).')
      return
    }
    const draft = buildDraft()
    saveLusDraft(draftKey, draft)
    setSaveState('saving')
    const ok = await onSaved(draft)
    if (ok === false) {
      setSaveState('failed')
      return
    }
    clearLusDraft(draftKey)
    dirtyRef.current = false
    setSaveState('idle')
  }

  // Save this step to the server, then open the next step. If the network is
  // down the data stays on the device and the wizard still moves on.
  async function saveStep(next: number) {
    if (saveState === 'saving') return
    const draft = buildDraft()
    saveLusDraft(draftKey, draft)
    setSaveState('saving')
    const ok = await onSaved(draft, { keepOpen: true })
    if (ok === false) {
      setSaveState('failed')
    } else {
      dirtyRef.current = false
      setSaveState('saved')
      setSavedAt(new Date().toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' }))
    }
    if (next !== step) goTo(next)
  }

  function jumpTo(i: number) {
    if (i === step) return
    if (dirtyRef.current) void saveStep(i)
    else goTo(i)
  }

  function discardDraft() {
    clearLusDraft(draftKey)
    dirtyRef.current = false
    onCancel()
  }

  function markDirty() {
    dirtyRef.current = true
  }



  // ---- Bedside wizard ------------------------------------------------------
  const reduceMotion = useReducedMotion()
  const formRef = useRef<HTMLFormElement>(null)
  const [step, setStep] = useState(() => (init?.postHdWeightKg != null ? 5 : existing ? 2 : 0))
  const [dir, setDir] = useState(1)
  const [submitIntent, setSubmitIntent] = useState<'pre' | 'final'>('final')
  const [missingMsg, setMissingMsg] = useState<string | null>(null)

  function goTo(i: number) {
    const next = Math.max(0, Math.min(5, i))
    setDir(next >= step ? 1 : -1)
    if (next >= 3 && !showPostHd) setShowPostHd(true)
    setStep(next)
    setMissingMsg(null)
    window.setTimeout(() => formRef.current?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' }), 30)
  }

  function blockEnterSubmit(e: KeyboardEvent<HTMLFormElement>) {
    // A wizard must not save because Enter was pressed in a number field.
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault()
  }

  const enrollmentChecks = (() => {
    if (!enrollment) return null
    const inc = enrollment.inclusionCriteria ?? []
    const exc = enrollment.exclusionCriteriaPresent ?? []
    const allInc = LUS_INCLUSION_CRITERIA.every((c) => inc.includes(c))
    return {
      consent: !!enrollment.consentDate,
      assent: !!enrollment.childAssent,
      incMet: LUS_INCLUSION_CRITERIA.filter((c) => inc.includes(c)).length,
      incTotal: LUS_INCLUSION_CRITERIA.length,
      excPresent: exc,
      allocated: !!(enrollment.randomizationCode || enrollment.matchedPair),
      eligible: !!enrollment.consentDate && allInc && exc.length === 0,
    }
  })()

  // Step 1 is asked one question at a time: eligibility (once per patient),
  // then the confounders for today, then the remaining cards.
  const [phase0, setPhase0] = useState<'elig' | 'conf' | 'rest'>(() =>
    existing ? 'rest' : enrollmentChecks && !enrollmentChecks.eligible ? 'elig' : 'conf'
  )
  const [confNo, setConfNo] = useState<Record<string, boolean>>({})
  const confYesNo = (id: string, value: boolean, set: (v: boolean) => void) => ({
    value: value ? true : confNo[id] ? false : null,
    set: (v: boolean | string | null) => {
      markDirty()
      set(v === true)
      setConfNo((p) => ({ ...p, [id]: v === false }))
    },
  })
  const confounderQuestions: OneByOneQuestion[] = [
    {
      id: 'interval',
      section: 'عوامل مخدوش‌کننده',
      text: 'چند ساعت از پایان دیالیز قبلی گذشته؟',
      hint: '۶۰ ساعت یا بیشتر = فاصله‌ی طولانی (B-lines بیشتر انتظار می‌رود)',
      kind: 'number',
      value: extra.interdialyticIntervalHours,
      set: (v) => {
        markDirty()
        setX('interdialyticIntervalHours', String(v ?? ''))
      },
    },
    {
      id: 'machine',
      section: 'عوامل مخدوش‌کننده',
      text: 'شماره‌ی دستگاه دیالیز',
      kind: 'text',
      value: extra.dialysisMachine,
      set: (v) => {
        markDirty()
        setX('dialysisMachine', String(v ?? ''))
      },
    },
    {
      id: 'resp',
      section: 'عوامل مخدوش‌کننده',
      text: 'الان عفونت تنفسی دارد؟ (سرفه، URTI، pneumonia)',
      kind: 'yesno',
      good: 'no',
      ...confYesNo('resp', flags.currentRespInfection, (v) => setF('currentRespInfection', v)),
    },
    {
      id: 'fever',
      section: 'عوامل مخدوش‌کننده',
      text: 'امروز تب (≥ 38 °C) دارد؟',
      kind: 'yesno',
      good: 'no',
      ...confYesNo('fever', flags.fever, (v) => setF('fever', v)),
    },
    {
      id: 'hosp',
      section: 'از نقطه‌ی زمانی قبل',
      text: 'از نوبت قبلی تا امروز بستری شده؟',
      kind: 'yesno',
      good: 'no',
      ...confYesNo('hosp', flags.hospitalization, (v) => setF('hospitalization', v)),
    },
    {
      id: 'extraHd',
      section: 'از نقطه‌ی زمانی قبل',
      text: 'دیالیز اضافه / اورژانسی برای حجم داشته؟',
      kind: 'yesno',
      good: 'no',
      ...confYesNo('extraHd', flags.extraDialysisSession, (v) => setF('extraDialysisSession', v)),
    },
    ...LUS_COINTERVENTIONS.map<OneByOneQuestion>((c) => ({
      id: `co:${c}`,
      section: 'مداخلات همزمان (از نوبت قبل)',
      text: COINTERVENTION_FA[c] ?? c,
      kind: 'yesno',
      good: 'no',
      ...confYesNo(`co:${c}`, cointerventions.includes(c), (v) => {
        if (v !== cointerventions.includes(c)) toggleCointervention(c)
      }),
    })),
  ]

  const ufRateHigh = computed.ufRateMlKgH != null && computed.ufRateMlKgH > 13
  const safetyEvents = [
    intradialyticHypotension && 'افت فشار حین دیالیز (IDH)',
    intradialyticMuscleCramp && 'کرامپ عضلانی',
    salineBolusRequired && 'نیاز به سرم',
    ufInterruption && 'قطع UF',
    earlyTermination && 'قطع زودرس دیالیز',
    intradialyticSymptoms.includes('Seizure') && 'تشنج',
    intradialyticSymptoms.includes('Chest pain') && 'درد قفسه سینه',
    ufRateHigh && `سرعت UF ${computed.ufRateMlKgH?.toFixed(1)} mL/kg/h (> 13)`,
    flags.hospitalization && 'بستری از نقطه‌ی زمانی قبل',
    flags.extraDialysisSession && 'دیالیز اضافه/اورژانسی برای حجم',
  ].filter(Boolean) as string[]

  const studyDayNum = xNum('studyDay')
  const upcoming =
    enrollment?.enrollmentDate != null
      ? nextTimePoint(
          enrollment.enrollmentDate,
          [...(completedStudyDays ?? []), ...(studyDayNum != null && showPostHd ? [studyDayNum] : [])],
          sessionDate
        )
      : null

  const decisionLabel: Record<string, string> = { decrease: 'کاهش وزن خشک', increase: 'افزایش وزن خشک', no_change: 'بدون تغییر', review: 'بررسی بیشتر' }

  const missingFinal = [
    !extra.studyDay && 'روز مطالعه',
    computed.preLusTotal == null && 'LUS قبل از دیالیز (۱۲ ناحیه)',
    toNum(postHdWeightKg) == null && 'وزن بعد از دیالیز',
    computed.postLusTotal == null && 'LUS بعد از دیالیز (۱۲ ناحیه)',
    toNum(postIvcMaxMm) == null && 'IVC بعد از دیالیز',
    toNum(postHdSbp) == null && 'فشار خون بعد از دیالیز',
    !lusGuidedDecision && 'تصمیم وزن خشک',
  ].filter(Boolean) as string[]

  const wizardSteps: WizardStep[] = [
    {
      title: 'شروع جلسه و شرایط پایه',
      subtitle: 'معیارهای ورود، معاینه، آزمایش، مخدوش‌کننده‌ها، آلارم',
      done: !!extra.studyDay && toNum(preHdWeightKg) != null && toNum(targetWeightKg) != null,
    },
    {
      title: 'سونوگرافی پایه (قبل از دیالیز)',
      subtitle: 'LUS دوازده ناحیه، IVC، فشار خون و فرمول‌ها',
      done: computed.preLusTotal != null && toNum(preIvcMaxMm) != null && toNum(preHdSbp) != null,
    },
    {
      title: 'حین دیالیز',
      subtitle: 'علائم، سرم، کرامپ، IDH و شرایط خروج از مطالعه',
      done: toNum(dialysisDurationHours) != null && toNum(ufVolumeMl) != null,
    },
    {
      title: 'سونوگرافی نهایی (بعد از دیالیز)',
      subtitle: 'وزن، LUS، IVC، فشار خون و UF',
      done: showPostHd && toNum(postHdWeightKg) != null && computed.postLusTotal != null && toNum(postIvcMaxMm) != null,
    },
    {
      title:
        studyGroup === 'group2_lus_guided' ? 'تصمیم گروه مداخله' : studyGroup === 'group1_standard' ? 'تصمیم گروه شاهد' : 'تخصیص گروه',
      subtitle:
        studyGroup === 'group2_lus_guided'
          ? 'پیشنهاد بر اساس LUS/IVC، شرط فشار، گام ۱٪'
          : studyGroup === 'group1_standard'
            ? 'تصمیم استاد بدون دیدن سونو، کورسازی'
            : 'سنجش پایه تمام شد — جفت همسان و پاکت مهروموم',
      done:
        showPostHd &&
        (studyGroup === 'group2_lus_guided'
          ? !!lusGuidedDecision
          : studyGroup === 'group1_standard'
            ? !!(extra.dwDecidedBy || lusGuidedDecision)
            : false),
    },
    {
      title: 'جمع‌بندی جلسه',
      subtitle: 'مقایسه قبل و بعد، تصمیم، نوبت بعدی',
      done: showPostHd && missingFinal.length === 0,
    },
  ]

  const studyLabel = [enrollment?.randomizationCode || enrollment?.matchedPair || 'LUS study', extra.studyDay ? `day ${extra.studyDay}` : '']
    .filter(Boolean)
    .join(' ')

  return (
    <form
      ref={formRef}
      className="soap-form lus-form"
      onSubmit={handleSubmit}
      onKeyDown={blockEnterSubmit}
      onInputCapture={markDirty}
      onChangeCapture={markDirty}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest('button[type="button"]')) markDirty()
      }}
    >
      {droppedStaleDraft && !restored && (
        <p className="lusw-saved" dir="rtl">
          ✓ اطلاعات تازه‌تر سرور بارگذاری شد (پیش‌نویس قدیمی این دستگاه کنار گذاشته شد).
        </p>
      )}
      {restored && (
        <div className="aki-banner aki-banner--warning" dir="rtl">
          <strong>پیش‌نویس ذخیره‌شده روی همین دستگاه بازیابی شد</strong>
          <span className="patient-meta">
            آخرین تغییر: {new Date(restored.savedAt).toLocaleString('fa-IR')} — ادامه بده و در پایان Save بزن.
          </span>
          <button type="button" className="button-secondary" onClick={discardDraft}>
            حذف پیش‌نویس و بستن فرم
          </button>
        </div>
      )}
      <LusStepHeader steps={wizardSteps} current={step} onJump={jumpTo} />
      <p className="lusw-build" dir="rtl">
        ذخیره خودکار روی دستگاه فعال است · نسخه {buildLabel()}{' '}
        <button type="button" className="lus-fill-zero" onClick={() => void forceAppUpdate()}>
          به‌روزرسانی اپ
        </button>
      </p>

      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.div
          key={step}
          className="lusw-step"
          custom={dir}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: dir * -40 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: dir * 40 }}
          transition={{ duration: reduceMotion ? 0.1 : 0.28, ease: [0.22, 1, 0.36, 1] }}
        >
          {step === 0 && (
            <div className="lusq-phases" dir="rtl">
              {(
                [
                  ['elig', 'ورود به مطالعه'],
                  ['conf', 'عوامل مخدوش‌کننده'],
                  ['rest', 'معاینه و بقیه'],
                ] as const
              ).map(([k, label], i) => (
                <button
                  key={k}
                  type="button"
                  className={`lusq-phase${phase0 === k ? ' lusq-phase--on' : ''}`}
                  onClick={() => setPhase0(k)}
                  disabled={k === 'elig' && (!enrollment || !onSaveEnrollment)}
                >
                  {i + 1}. {label}
                </button>
              ))}
            </div>
          )}
          {step === 0 && phase0 === 'elig' && enrollment && onSaveEnrollment && (
            <LusEligibilityQuiz enrollment={enrollment} onSave={onSaveEnrollment} onClose={() => setPhase0('conf')} />
          )}
          {step === 0 && phase0 === 'conf' && (
            <div className="dash-card lusq-wrap">
              <div className="dash-card-header">
                <h3 className="dash-card-title">عوامل مخدوش‌کننده‌ی امروز — سؤال به سؤال</h3>
              </div>
              <OneByOneQuiz
                questions={confounderQuestions}
                onDone={() => {
                  setPhase0('rest')
                  void saveStep(0)
                }}
              />
            </div>
          )}
          {step === 0 && phase0 === 'rest' && (
            <>
              <div className="dash-card lusw-elig" dir="rtl">
                <div className="dash-card-header">
                  <h3 className="dash-card-title">بررسی شرایط ورود به مطالعه</h3>
                </div>
                {!enrollmentChecks ? (
                  <p className="patient-meta">این بیمار هنوز ثبت‌نام (Enroll) نشده است.</p>
                ) : (
                  <>
                    <span className={enrollmentChecks.eligible ? 'lusw-badge lusw-badge--ok' : 'lusw-badge lusw-badge--warn'}>
                      {enrollmentChecks.eligible ? 'واجد شرایط' : 'ثبت‌نام ناقص — معیارها را سؤال به سؤال چک کن'}
                    </span>
                    {onSaveEnrollment && (
                      <button type="button" className="button-secondary lusq-recheck" onClick={() => setPhase0('elig')}>
                        چک معیارهای ورود، سؤال به سؤال
                      </button>
                    )}
                    <ul className="lusw-checks">
                      <li className={enrollmentChecks.consent ? 'ok' : 'bad'}>رضایت‌نامه والدین</li>
                      <li className={enrollmentChecks.assent ? 'ok' : 'bad'}>رضایت کودک (assent)</li>
                      <li className={enrollmentChecks.incMet === enrollmentChecks.incTotal ? 'ok' : 'bad'}>
                        معیارهای ورود: {enrollmentChecks.incMet} از {enrollmentChecks.incTotal}
                      </li>
                      <li className={enrollmentChecks.excPresent.length === 0 ? 'ok' : 'bad'}>
                        معیار خروج: {enrollmentChecks.excPresent.length === 0 ? 'ندارد' : enrollmentChecks.excPresent.join('، ')}
                      </li>
                      <li className={enrollmentChecks.allocated ? 'ok' : 'bad'}>
                        تخصیص تصادفی / جفت همسان ثبت شده
                      </li>
                    </ul>
                  </>
                )}
              </div>
      <div className="dash-card" id="lus-sec-protocol">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Protocol time point &amp; LUS operator</h3>
        </div>
        <div className="field-grid">
          <label>
            Study time point
            <select value={extra.studyDay} onChange={(e) => setX('studyDay', e.target.value)}>
              <option value="">—</option>
              {STUDY_DAYS.map((d) => (
                <option key={d} value={d}>
                  Day {d}
                </option>
              ))}
              <option value="0">Unscheduled / extra</option>
            </select>
          </label>
          <label>
            LUS/IVC operator
            <input value={extra.lusOperator} onChange={(e) => setX('lusOperator', e.target.value)} placeholder="Name / initials" />
          </label>
          <label>
            Image quality
            <select value={extra.lusImageQuality} onChange={(e) => setX('lusImageQuality', e.target.value as LusImageQuality)}>
              <option value="">—</option>
              <option value="adequate">Adequate</option>
              <option value="limited">Limited</option>
              <option value="inadequate">Inadequate (exclusion criterion)</option>
            </select>
          </label>
        </div>
        <div className="field-grid">
          {boolField('midWeekSession', 'Mid-week session')}
          {boolField('operatorBlinded', 'Operator blinded to group allocation')}
        </div>
      </div>
      <div className="dash-card" id="lus-sec-pre">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Session &amp; Pre-HD assessment</h3>
        </div>
        {patientSummary && <p className="patient-meta">{patientSummary}</p>}
        <div className="field-grid">
          <label>
            Session date
            <input type="date" value={sessionDate} onChange={(e) => setSessionDate(e.target.value || today())} required />
          </label>
          <label>
            Height (cm)
            <input type="number" inputMode="decimal" step="any" value={heightCm} onChange={(e) => setHeightCm(e.target.value)} required />
          </label>
          <label>
            Pre-HD weight (kg)
            <input type="number" inputMode="decimal" step="any" value={preHdWeightKg} onChange={(e) => setPreHdWeightKg(e.target.value)} required />
          </label>
          <label>
            Target / dry weight (kg)
            <input type="number" inputMode="decimal" step="any" value={targetWeightKg} onChange={(e) => setTargetWeightKg(e.target.value)} required />
          </label>
        </div>
        <p className="patient-meta">
          BSA (Mosteller): {computed.bsaM2 != null ? `${computed.bsaM2.toFixed(2)} m²` : '—'} · Pre-HD weight above target:{' '}
          {computed.preHdWeightAboveTargetKg != null ? `${computed.preHdWeightAboveTargetKg.toFixed(2)} kg` : '—'}
          {derivedExtra.preWeightDeviationPct != null ? ` (${derivedExtra.preWeightDeviationPct.toFixed(1)}% of target)` : ''}
          {derivedExtra.heightPct != null ? ` · Height percentile: ${derivedExtra.heightPct.toFixed(0)}` : ''}
        </p>
        <div className="field-grid">
          {numField('preHdHeartRate', 'Heart rate (/min)')}
          {numField('preHdRespRate', 'Respiratory rate (/min)')}
          {numField('preHdSpo2', 'SpO₂ (%)')}
        </div>
        <div className="field-grid">
          <label className="checkbox-label">
            <input type="checkbox" checked={preHdEdema} onChange={(e) => setPreHdEdema(e.target.checked)} />
            Peripheral edema
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={preHdDyspnea} onChange={(e) => setPreHdDyspnea(e.target.checked)} />
            Dyspnea
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={preHdCrackles} onChange={(e) => setPreHdCrackles(e.target.checked)} />
            Crackles on auscultation
          </label>
          {boolField('preHdHepatomegaly', 'Hepatomegaly')}
        </div>
      </div>
      <div className="dash-card">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Labs (optional, at each time point)</h3>
        </div>
        <div className="field-grid">
          {numField('labUreaPre', 'Urea pre-HD (mg/dL)')}
          {numField('labUreaPost', 'Urea post-HD (mg/dL)')}
          {numField('labHb', 'Hemoglobin (g/dL)')}
          {numField('labAlbumin', 'Albumin (g/dL)')}
          {numField('labSodium', 'Na (mmol/L)')}
          {numField('labPotassium', 'K (mmol/L)')}
          {numField('labNtProbnp', 'NT-proBNP (pg/mL)')}
        </div>
        <p className="patient-meta">
          URR: {derivedExtra.urr != null ? `${derivedExtra.urr.toFixed(0)}%` : '—'} · spKt/V (Daugirdas II):{' '}
          {derivedExtra.ktv != null ? derivedExtra.ktv.toFixed(2) : '— (needs post-HD weight)'}
        </p>
      </div>
      <div className="dash-card">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Confounders on the day of measurement</h3>
        </div>
        <div className="field-grid">
          {numField('interdialyticIntervalHours', 'Hours since end of previous HD')}
          <label>
            Dialysis machine no.
            <input value={extra.dialysisMachine} onChange={(e) => setX('dialysisMachine', e.target.value)} placeholder="e.g. 3" />
          </label>
        </div>
        <p className="patient-meta">
          Interval:{' '}
          {derivedExtra.longInterval == null ? '—' : derivedExtra.longInterval ? 'LONG gap (≥ 60 h) — B-lines expected higher' : 'short gap'}
          {' · '}Measure each patient at the same position in the week at every time point.
        </p>
        <div className="field-grid">
          {boolField('currentRespInfection', 'Respiratory infection now (cough, URTI, pneumonia)')}
          {boolField('fever', 'Fever (≥ 38 °C) today')}
        </div>
        {derivedExtra.exclusions.length > 0 && (
          <div className="aki-banner aki-banner--warning">
            <strong>Kept in the dataset (ITT) but excluded from the per-protocol LUS analysis</strong>
            <span className="patient-meta">{derivedExtra.exclusions.map((r) => PRIMARY_EXCLUSION_LABELS[r]).join(' · ')}</span>
          </div>
        )}
        <label>Co-interventions since the last time point</label>
        <div className="field-grid">
          {LUS_COINTERVENTIONS.map((c) => (
            <label key={c} className="checkbox-label">
              <input type="checkbox" checked={cointerventions.includes(c)} onChange={() => toggleCointervention(c)} />
              {c}
            </label>
          ))}
        </div>
      </div>
      <div className="dash-card">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Between sessions &amp; adverse events</h3>
        </div>
        <div className="field-grid">
          {numField('interdialyticHomeSbp', 'Interdialytic / home SBP (mean)')}
          {numField('interdialyticHomeDbp', 'Interdialytic / home DBP (mean)')}
        </div>
        <div className="field-grid">
          {boolField('hospitalization', 'Hospitalization since last time point')}
          {boolField('extraDialysisSession', 'Extra / emergency dialysis for fluid overload')}
        </div>
        <label>
          Adverse event details
          <input value={extra.adverseEventNote} onChange={(e) => setX('adverseEventNote', e.target.value)} />
        </label>
      </div>
              <HdRescanTimer
                sessionDate={sessionDate}
                startTime={extra.hdStartTime}
                onStartTime={(v) => setX('hdStartTime', v)}
                durationHours={dialysisDurationHours}
                onDuration={setDialysisDurationHours}
                label={studyLabel}
              />
            </>
          )}

          {step === 1 && (
            <>
      {zoneGrid('lus-sec-prelus', `Pre-HD lung ultrasound (total: ${computed.preLusTotal ?? '—'} / 36)`, preLus, (key, value) =>
        setPreLus((prev) => ({ ...prev, [key]: value }))
      )}
      <div className="dash-card" id="lus-sec-preivc">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Pre-HD IVC &amp; BP</h3>
        </div>
        <div className="field-grid">
          <label>
            IVC max diameter (mm)
            <input type="number" inputMode="decimal" step="any" value={preIvcMaxMm} onChange={(e) => setPreIvcMaxMm(e.target.value)} />
          </label>
          <label>
            IVC min diameter (mm)
            <input type="number" inputMode="decimal" step="any" value={preIvcMinMm} onChange={(e) => setPreIvcMinMm(e.target.value)} />
          </label>
          <label>
            IVC respiratory variation (%)
            <input type="number" inputMode="decimal" step="any" value={preIvcRespVariationPct} onChange={(e) => setPreIvcRespVariationPct(e.target.value)} />
          </label>
          <label>
            Systolic BP (mmHg)
            <input type="number" inputMode="decimal" step="any" value={preHdSbp} onChange={(e) => setPreHdSbp(e.target.value)} />
          </label>
          <label>
            Diastolic BP (mmHg)
            <input type="number" inputMode="decimal" step="any" value={preHdDbp} onChange={(e) => setPreHdDbp(e.target.value)} />
          </label>
          <label>
            Residual urine output (mL/day)
            <input type="number" inputMode="decimal" step="any" value={residualUrineOutputMl} onChange={(e) => setResidualUrineOutputMl(e.target.value)} />
          </label>
        </div>
        <label>
          IVC impression
          <select value={extra.preIvcImpression} onChange={(e) => setX('preIvcImpression', e.target.value as IvcImpression)}>
            <option value="">—</option>
            <option value="plethoric">Plethoric / non-collapsing</option>
            <option value="normal">Normal</option>
            <option value="collapsed">Collapsed / flat</option>
          </select>
        </label>
        <p className="patient-meta">
          IVC max / BSA: {computed.preIvcMaxBsa != null ? `${computed.preIvcMaxBsa.toFixed(1)} mm/m²` : '—'} · Collapsibility (calc):{' '}
          {derivedExtra.preCi != null ? `${derivedExtra.preCi.toFixed(0)}%` : '—'} · LUS–IVC:{' '}
          {derivedExtra.preAgreement ? LUS_IVC_AGREEMENT_LABELS[derivedExtra.preAgreement] : '—'}
        </p>
        <p className="patient-meta">Pre-HD BP (AAP 2017): {fmtIdx(derivedExtra.preBp)}</p>
        <div className="lus-aht" dir="rtl">
          <div className="lus-aht-head">
            <strong>داروهای ضد فشار خون</strong>
            <span className="patient-meta">
              {ahtList.length > 0 ? `${ahtList.length} دارو` : 'دارو ندارد'}
              {ahtChangedVsPrev === true && ' · نسبت به نوبت قبل تغییر کرده'}
              {ahtChangedVsPrev === false && ' · مثل نوبت قبل'}
            </span>
          </div>
          <datalist id="lus-aht-drugs">
            {LUS_ANTIHYPERTENSIVE_DRUGS.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
          {ahts.map((a, i) => (
            <div className="lus-aht-row" key={i} dir="ltr">
              <input
                className="lus-aht-drug"
                list="lus-aht-drugs"
                placeholder="Drug"
                value={a.drug}
                onChange={(e) => setAht(i, { drug: e.target.value })}
              />
              <input
                className="lus-aht-dose"
                type="number"
                inputMode="decimal"
                step="any"
                placeholder="Dose"
                value={a.dose}
                onChange={(e) => setAht(i, { dose: e.target.value })}
              />
              <select value={a.unit} onChange={(e) => setAht(i, { unit: e.target.value })}>
                {LUS_DOSE_UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
              <select value={a.frequency} onChange={(e) => setAht(i, { frequency: e.target.value })}>
                <option value="">Freq.</option>
                {LUS_DOSE_FREQUENCIES.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <button
                type="button"
                className="lus-aht-del"
                aria-label="حذف دارو"
                onClick={() => {
                  markDirty()
                  setAhts((prev) => prev.filter((_, k) => k !== i))
                }}
              >
                ×
              </button>
            </div>
          ))}
          <button
            type="button"
            className="button-secondary lus-aht-add"
            onClick={() => {
              markDirty()
              setAhts((prev) => [...prev, { drug: '', dose: '', unit: 'mg', frequency: '' }])
            }}
          >
            + افزودن دارو
          </button>
        </div>
        <div className="field-grid">
          {ahtList.length === 0 && numField('antihypertensiveCount', 'No. of antihypertensive drugs')}
          {boolField('antihypertensiveChanged', 'Antihypertensives changed since last time point')}
        </div>
        {flags.antihypertensiveChanged && (
          <label>
            Antihypertensive change (drug / dose)
            <input value={extra.antihypertensiveChangeNote} onChange={(e) => setX('antihypertensiveChangeNote', e.target.value)} />
          </label>
        )}
      </div>
              <div className="dash-card lusw-formulas" dir="rtl">
                <div className="dash-card-header">
                  <h3 className="dash-card-title">فرمول‌های قبل از دیالیز</h3>
                </div>
                <dl>
                  <dt>BSA (Mosteller) = √(قد × وزن / 3600)</dt>
                  <dd>{computed.bsaM2 != null ? `${computed.bsaM2.toFixed(2)} m²` : '—'}</dd>
                  <dt>IVC max / BSA (کوچک اگر &lt; 5 mm/m²)</dt>
                  <dd>{computed.preIvcMaxBsa != null ? `${computed.preIvcMaxBsa.toFixed(1)} mm/m²` : '—'}</dd>
                  <dt>Collapsibility = (max − min) / max × 100</dt>
                  <dd>{derivedExtra.preCi != null ? `${derivedExtra.preCi.toFixed(0)}%` : '—'}</dd>
                  <dt>وزن بالای وزن هدف = وزن قبل − وزن هدف</dt>
                  <dd>
                    {computed.preHdWeightAboveTargetKg != null ? `${computed.preHdWeightAboveTargetKg.toFixed(2)} kg` : '—'}
                    {derivedExtra.preWeightDeviationPct != null ? ` (${derivedExtra.preWeightDeviationPct.toFixed(1)}%)` : ''}
                  </dd>
                  <dt>IDWG = وزن قبل − وزن بعد از دیالیز قبلی</dt>
                  <dd>
                    {computed.interdialyticWeightGainKg != null ? `${computed.interdialyticWeightGainKg.toFixed(2)} kg` : '—'}
                    {derivedExtra.interdialyticWeightGainPct != null ? ` (${derivedExtra.interdialyticWeightGainPct.toFixed(1)}%)` : ''}
                  </dd>
                  <dt>فشار خون قبل (AAP 2017)</dt>
                  <dd>{fmtIdx(derivedExtra.preBp)}</dd>
                  <dt>صدک ۵۰ فشار برای سن و جنس (شرط کاهش)</dt>
                  <dd>{bp50 ? `${bp50.sbp}/${bp50.dbp} mmHg` : '—'}</dd>
                </dl>
              </div>
            </>
          )}

          {step === 2 && (
            <>
      <div className="dash-card" id="lus-sec-hd">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Dialysis session data</h3>
        </div>
        <div className="field-grid">
          <label>
            Duration (hours)
            <input type="number" inputMode="decimal" step="any" value={dialysisDurationHours} onChange={(e) => setDialysisDurationHours(e.target.value)} />
          </label>
          <label>
            UF volume (mL)
            <input type="number" inputMode="decimal" step="any" value={ufVolumeMl} onChange={(e) => setUfVolumeMl(e.target.value)} />
          </label>
          {numField('plannedUfMl', 'Planned UF goal (mL)')}
          {numField('bloodFlowMlMin', 'Blood flow Qb (mL/min)')}
          {numField('dialysateSodium', 'Dialysate Na (mmol/L)')}
          {numField('dialysateTempC', 'Dialysate temp (°C)')}
          <label>
            Previous post-HD weight (kg)
            <input
              type="number"
              inputMode="decimal"
              step="any"
              value={previousPostHdWeightKgInput}
              onChange={(e) => setPreviousPostHdWeightKgInput(e.target.value)}
            />
          </label>
        </div>
        <p className="patient-meta">
          UF rate: {computed.ufRateMlKgH != null ? `${computed.ufRateMlKgH.toFixed(1)} mL/kg/h` : '—'}
          {computed.ufRateMlKgH != null && computed.ufRateMlKgH > 13 ? ' — above 13 mL/kg/h planning cap' : ''} · Interdialytic
          weight gain: {computed.interdialyticWeightGainKg != null ? `${computed.interdialyticWeightGainKg.toFixed(2)} kg` : '—'}
          {derivedExtra.interdialyticWeightGainPct != null ? ` (${derivedExtra.interdialyticWeightGainPct.toFixed(1)}% of target)` : ''}
        </p>
        <div className="field-grid">
          {numField('intradialyticNadirSbp', 'Nadir SBP during HD (q30 min)')}
          {numField('intradialyticNadirDbp', 'Nadir DBP during HD')}
          {numField('salineVolumeMl', 'Saline given (mL)')}
        </div>
        <div className="field-grid">
          <label className="checkbox-label">
            <input type="checkbox" checked={intradialyticHypotension} onChange={(e) => setIntradialyticHypotension(e.target.checked)} />
            Intradialytic hypotension
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={intradialyticMuscleCramp} onChange={(e) => setIntradialyticMuscleCramp(e.target.checked)} />
            Intradialytic muscle cramp
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={salineBolusRequired} onChange={(e) => setSalineBolusRequired(e.target.checked)} />
            Saline bolus required
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={ufInterruption} onChange={(e) => setUfInterruption(e.target.checked)} />
            UF interruption during dialysis
          </label>
          <label className="checkbox-label">
            <input type="checkbox" checked={earlyTermination} onChange={(e) => setEarlyTermination(e.target.checked)} />
            Early termination of dialysis
          </label>
        </div>
        <label>Intradialytic symptoms</label>
        <div className="field-grid">
          {INTRADIALYTIC_SYMPTOMS.map((sym) => (
            <label key={sym} className="checkbox-label">
              <input type="checkbox" checked={intradialyticSymptoms.includes(sym)} onChange={() => toggleSymptom(sym)} />
              {sym}
            </label>
          ))}
        </div>
        <p className="patient-meta">
          IDH (KDOQI): fall in SBP ≥20 mmHg or MAP ≥10 mmHg with symptoms or need for intervention.
        </p>
      </div>
              <div className="dash-card" dir="rtl">
                <div className="dash-card-header">
                  <h3 className="dash-card-title">عوارض و شرایط خروج از مطالعه</h3>
                </div>
                {safetyEvents.length === 0 && derivedExtra.exclusions.length === 0 ? (
                  <span className="lusw-badge lusw-badge--ok">مورد قابل توجهی ثبت نشده</span>
                ) : (
                  <ul className="lusw-checks">
                    {safetyEvents.map((t) => (
                      <li key={t} className="bad">
                        {t}
                      </li>
                    ))}
                    {derivedExtra.exclusions.map((r) => (
                      <li key={r} className="bad">
                        حذف از تحلیل per-protocol: {PRIMARY_EXCLUSION_LABELS[r]}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="patient-meta">
                  اگر بیمار پیوند شد، به دیالیز صفاقی رفت، رضایتش را پس گرفت یا یک نقطه‌ی زمانی را از دست داد، از «Enrollment details» وضعیت او را
                  «withdrawn» کن.
                </p>
              </div>
            </>
          )}

          {step === 3 && (
            <>
          <div className="dash-card" id="lus-sec-post">
            <div className="dash-card-header">
              <h3 className="dash-card-title">Post-HD assessment</h3>
            </div>
            <label>
              Post-HD weight (kg)
              <input type="number" inputMode="decimal" step="any" value={postHdWeightKg} onChange={(e) => setPostHdWeightKg(e.target.value)} />
            </label>
            <p className="patient-meta">
              Weight loss: {computed.weightLossKg != null ? `${computed.weightLossKg.toFixed(2)} kg (${computed.weightLossPct?.toFixed(1)}%)` : '—'} ·
              Post-HD weight vs dry weight: {computed.postHdWeightVsDryKg != null ? `${computed.postHdWeightVsDryKg.toFixed(2)} kg` : '—'}
              {derivedExtra.postWeightDeviationPct != null ? ` (${derivedExtra.postWeightDeviationPct.toFixed(1)}%)` : ''}
            </p>
            <div className="field-grid">
              {numField('postLusMinutesAfterHd', 'LUS done … min after HD end')}
              {numField('postHdHeartRate', 'Heart rate (/min)')}
              {numField('postHdSpo2', 'SpO₂ (%)')}
            </div>
          </div>
          {zoneGrid('lus-sec-postlus', `Post-HD lung ultrasound (total: ${computed.postLusTotal ?? '—'} / 36)`, postLus, (key, value) =>
            setPostLus((prev) => ({ ...prev, [key]: value }))
          )}
          <p className="patient-meta" style={{ marginTop: -8 }}>
            LUS change: {computed.lusChange != null ? `${computed.lusChange} points (${computed.lusChangePct?.toFixed(0)}%)` : '—'}
          </p>
          <div className="dash-card" id="lus-sec-postivc">
            <div className="dash-card-header">
              <h3 className="dash-card-title">Post-HD IVC &amp; BP</h3>
            </div>
            <div className="field-grid">
              <label>
                IVC max diameter (mm)
                <input type="number" inputMode="decimal" step="any" value={postIvcMaxMm} onChange={(e) => setPostIvcMaxMm(e.target.value)} />
              </label>
              <label>
                IVC min diameter (mm)
                <input type="number" inputMode="decimal" step="any" value={postIvcMinMm} onChange={(e) => setPostIvcMinMm(e.target.value)} />
              </label>
              <label>
                IVC respiratory variation (%)
                <input type="number" inputMode="decimal" step="any" value={postIvcRespVariationPct} onChange={(e) => setPostIvcRespVariationPct(e.target.value)} />
              </label>
              <label>
                Systolic BP (mmHg)
                <input type="number" inputMode="decimal" step="any" value={postHdSbp} onChange={(e) => setPostHdSbp(e.target.value)} />
              </label>
              <label>
                Diastolic BP (mmHg)
                <input type="number" inputMode="decimal" step="any" value={postHdDbp} onChange={(e) => setPostHdDbp(e.target.value)} />
              </label>
            </div>
            <p className="patient-meta">
              IVC max / BSA: {computed.postIvcMaxBsa != null ? `${computed.postIvcMaxBsa.toFixed(1)} mm/m²` : '—'} · Δ IVC max:{' '}
              {computed.ivcMaxChangeMm != null ? `${computed.ivcMaxChangeMm.toFixed(1)} mm` : '—'} · Collapsibility (calc):{' '}
              {derivedExtra.postCi != null ? `${derivedExtra.postCi.toFixed(0)}%` : '—'}
            </p>
            <label>
              IVC impression
              <select value={extra.postIvcImpression} onChange={(e) => setX('postIvcImpression', e.target.value as IvcImpression)}>
                <option value="">—</option>
                <option value="plethoric">Plethoric / non-collapsing</option>
                <option value="normal">Normal</option>
                <option value="collapsed">Collapsed / flat</option>
              </select>
            </label>
            <p className="patient-meta">
              LUS–IVC: {derivedExtra.postAgreement ? LUS_IVC_AGREEMENT_LABELS[derivedExtra.postAgreement] : '—'}
            </p>
            <p className="patient-meta">Post-HD BP (AAP 2017): {fmtIdx(derivedExtra.postBp)}</p>
          </div>
          <div className="dash-card">
            <div className="dash-card-header">
              <h3 className="dash-card-title">Post-HD clinical volume assessment</h3>
            </div>
            <div className="field-grid">
              <label className="checkbox-label">
                <input type="checkbox" checked={postHdEdema} onChange={(e) => setPostHdEdema(e.target.checked)} />
                Peripheral edema
              </label>
              <label className="checkbox-label">
                <input type="checkbox" checked={postHdCrackles} onChange={(e) => setPostHdCrackles(e.target.checked)} />
                Crackles on auscultation
              </label>
              <label className="checkbox-label">
                <input type="checkbox" checked={postHdDyspnea} onChange={(e) => setPostHdDyspnea(e.target.checked)} />
                Dyspnea
              </label>
            </div>
            <label>
              Investigator volume assessment
              <select
                value={investigatorVolumeAssessment}
                onChange={(e) => setInvestigatorVolumeAssessment(e.target.value as InvestigatorVolumeAssessment)}
              >
                <option value="">—</option>
                <option value="euvolemia">Euvolemia</option>
                <option value="persistent_overload">Persistent volume overload</option>
                <option value="possible_hypovolemia">Possible hypovolemia</option>
                <option value="indeterminate">Indeterminate</option>
              </select>
            </label>
          </div>
            </>
          )}

          {step === 4 && (
            <>
          {studyGroup == null && (
            <div className="dash-card" dir="rtl">
              <div className="dash-card-header">
                <h3 className="dash-card-title">در انتظار تخصیص گروه</h3>
              </div>
              <p className="patient-meta">
                این جلسه‌ی سنجش پایه (روز ۱) است و هنوز گروهی تعیین نشده؛ تصمیم وزن هدف بعد از تخصیص گرفته می‌شود.
              </p>
              <ol className="lusq-steps">
                <li>جلسه را با «ذخیره» ثبت کن (سونوی قبل و بعد از دیالیز).</li>
                <li>
                  در صفحه‌ی پایان‌نامه، بخش «تخصیص بعد از سنجش پایه»: بیمار با هم‌جفتش (LUS پایه ≥ ۶ / &lt; ۶، گروه سنی، تعداد
                  جلسات در هفته) جفت می‌شود و پاکت مهروموم باز و نتیجه ثبت می‌شود.
                </li>
                <li>
                  اگر گروه مداخله شد، همین جلسه‌ی روز ۱ را دوباره باز کن: این مرحله «تصمیم گروه مداخله» می‌شود و وزن هدف جدید از
                  جلسه‌ی بعدی دیالیز اعمال می‌شود.
                </li>
              </ol>
            </div>
          )}
          {studyGroup === 'group2_lus_guided' && (
            <div className="dash-card" id="lus-sec-decision">
              <div className="dash-card-header">
                <h3 className="dash-card-title">LUS-guided dry weight adjustment</h3>
              </div>
              {suggestion && (
                <div className={`aki-banner ${suggestion.decision !== 'no_change' ? 'aki-banner--warning' : ''}`}>
                  <strong>Suggested decision: {suggestion.decision.replace('_', ' ')}</strong>
                  <span className="patient-meta">{suggestion.reasons.join(' · ')}</span>
                  <span className="patient-meta">This is a suggestion only — confirm or override below.</span>
                  {extra.studyDay !== '' && extra.studyDay !== '1' && extra.studyDay !== '15' && (
                    <span className="patient-meta">
                      Protocol: LUS-guided reductions (one 1% step) are made only at day 1 and day 15 — at this time point dry
                      weight follows standard care; a 1% increase for low LUS + small IVC with signs of hypovolemia is allowed at
                      any time point.
                    </span>
                  )}
                </div>
              )}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={dryWeightReassessmentNeeded}
                  onChange={(e) => setDryWeightReassessmentNeeded(e.target.checked)}
                />
                Is dry weight reassessment needed?
              </label>
              <label>
                LUS-guided dry weight decision
                <select value={lusGuidedDecision} onChange={(e) => setLusGuidedDecision(e.target.value as LusGuidedDecision)}>
                  <option value="">—</option>
                  <option value="decrease">Decrease dry weight</option>
                  <option value="increase">Increase dry weight</option>
                  <option value="no_change">No change</option>
                </select>
              </label>
              <label>
                Dry weight adjustment (kg)
                <input type="number" inputMode="decimal" step="any" value={dryWeightAdjustmentKg} onChange={(e) => setDryWeightAdjustmentKg(e.target.value)} />
              </label>
              <label>Reason for dry weight adjustment</label>
              <div className="field-grid">
                {ADJUSTMENT_REASONS.map((r) => (
                  <label key={r} className="checkbox-label">
                    <input type="checkbox" checked={adjustmentReason.includes(r)} onChange={() => toggleReason(r)} />
                    {r}
                  </label>
                ))}
              </div>
              <label>
                Safety check before dry weight adjustment
                <select value={safetyCheck} onChange={(e) => setSafetyCheck(e.target.value as SafetyCheck)}>
                  <option value="">—</option>
                  <option value="stable">Clinically stable — adjustment acceptable</option>
                  <option value="concern">Clinical concern — no adjustment</option>
                  <option value="indeterminate">Indeterminate — physician review required</option>
                </select>
              </label>
              <label>
                Physician/investigator confirmation
                <select value={physicianConfirmation} onChange={(e) => setPhysicianConfirmation(e.target.value as PhysicianConfirmation)}>
                  <option value="">—</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="not_confirmed">Not confirmed</option>
                  <option value="required_review">Required review</option>
                </select>
              </label>
              <p className="patient-meta">
                Suggested step for this child (1% of target weight):{' '}
                {derivedExtra.stepKg != null ? `${derivedExtra.stepKg.toFixed(2)} kg` : '—'} ·{' '}
                Protocol BP gate (end-session SBP and DBP ≥ 50th percentile for age/sex
                {bp50 ? ` = ${bp50.sbp}/${bp50.dbp}` : ''}, and no IDH):{' '}
                {derivedExtra.bpGate == null ? '—' : derivedExtra.bpGate ? 'passed' : 'NOT passed — no reduction per protocol'} · New
                target weight: {derivedExtra.newTarget != null ? `${derivedExtra.newTarget.toFixed(2)} kg` : '—'}
              </p>
              <div className="field-grid">
                <label>
                  Adjustment step
                  <select value={extra.adjustmentStep} onChange={(e) => setX('adjustmentStep', e.target.value)}>
                    <option value="">—</option>
                    <option value="1">Step 1 (day 1)</option>
                    <option value="2">Step 2 (day 15)</option>
                    <option value="3">Additional (outside protocol)</option>
                  </select>
                </label>
                {boolField('adjustmentImplemented', 'Applied from the next session')}
              </div>
            </div>
          )}
          {studyGroup === 'group1_standard' && (
            <div className="dash-card" id="lus-sec-decision">
              <div className="dash-card-header">
                <h3 className="dash-card-title">Dry weight change by treating physician (standard care)</h3>
              </div>
              <div className="field-grid">
                <label>
                  Dry weight decision
                  <select value={lusGuidedDecision} onChange={(e) => setLusGuidedDecision(e.target.value as LusGuidedDecision)}>
                    <option value="">—</option>
                    <option value="decrease">Decreased</option>
                    <option value="increase">Increased</option>
                    <option value="no_change">No change</option>
                  </select>
                </label>
                <label>
                  Change (kg)
                  <input type="number" inputMode="decimal" step="any" value={dryWeightAdjustmentKg} onChange={(e) => setDryWeightAdjustmentKg(e.target.value)} />
                </label>
              </div>
              <p className="patient-meta">
                New target weight: {derivedExtra.newTarget != null ? `${derivedExtra.newTarget.toFixed(2)} kg` : '—'} · LUS/IVC findings
                are recorded but not shown to the treating team.
              </p>
            </div>
          )}
      <div className="dash-card">
        <div className="dash-card-header">
          <h3 className="dash-card-title">Blinding &amp; contamination control</h3>
        </div>
        <div className="field-grid">
          <label>
            Dry weight decided by
            <input value={extra.dwDecidedBy} onChange={(e) => setX('dwDecidedBy', e.target.value)} placeholder="Attending / fellow name" />
          </label>
          {boolField('decisionMakerSawLus', 'Decision-maker saw the LUS/IVC result')}
        </div>
        {studyGroup === 'group1_standard' && flags.decisionMakerSawLus && (
          <p className="form-error">Control arm: the LUS result reached the decision-maker — record this as a protocol deviation.</p>
        )}
        <div className="field-grid">
          {boolField('clipsSaved', 'All 12-zone clips saved for blinded re-reading')}
          <label>
            Blinded second reader
            <input value={extra.blindedReader} onChange={(e) => setX('blindedReader', e.target.value)} />
          </label>
          {numField('blindedPreLusTotal', 'Blinded reader: pre-HD LUS total')}
          {numField('blindedPostLusTotal', 'Blinded reader: post-HD LUS total')}
        </div>
      </div>
            </>
          )}

          {step === 5 && (
            <>
              <div className="dash-card lusw-summary" dir="rtl">
                <div className="dash-card-header">
                  <h3 className="dash-card-title">جمع‌بندی جلسه</h3>
                </div>
                <div className="lusw-kpis">
                  <div>
                    <span>LUS قبل → بعد</span>
                    <strong dir="ltr">
                      {computed.preLusTotal ?? '—'} → {computed.postLusTotal ?? '—'}
                    </strong>
                    <small>{computed.lusChange != null ? `Δ ${computed.lusChange}` : ''}</small>
                  </div>
                  <div>
                    <span>وزن قبل → بعد</span>
                    <strong dir="ltr">
                      {preHdWeightKg || '—'} → {postHdWeightKg || '—'}
                    </strong>
                    <small>
                      {computed.weightLossKg != null ? `${computed.weightLossKg.toFixed(2)} kg (${computed.weightLossPct?.toFixed(1)}%)` : ''}
                    </small>
                  </div>
                  <div>
                    <span>UF</span>
                    <strong dir="ltr">{ufVolumeMl ? `${ufVolumeMl} mL` : '—'}</strong>
                    <small className={ufRateHigh ? 'lusw-warn' : ''}>
                      {computed.ufRateMlKgH != null ? `${computed.ufRateMlKgH.toFixed(1)} mL/kg/h` : ''}
                    </small>
                  </div>
                  <div>
                    <span>IVC/BSA قبل → بعد</span>
                    <strong dir="ltr">
                      {computed.preIvcMaxBsa?.toFixed(1) ?? '—'} → {computed.postIvcMaxBsa?.toFixed(1) ?? '—'}
                    </strong>
                    <small>mm/m²</small>
                  </div>
                  <div>
                    <span>فشار قبل → بعد</span>
                    <strong dir="ltr">
                      {preHdSbp || '—'}/{preHdDbp || '—'} → {postHdSbp || '—'}/{postHdDbp || '—'}
                    </strong>
                    <small>{bp50 ? `P50: ${bp50.sbp}/${bp50.dbp}` : ''}</small>
                  </div>
                  <div>
                    <span>تصمیم وزن خشک</span>
                    <strong>{lusGuidedDecision ? decisionLabel[lusGuidedDecision] ?? lusGuidedDecision : '—'}</strong>
                    <small dir="ltr">{derivedExtra.newTarget != null ? `→ ${derivedExtra.newTarget.toFixed(2)} kg` : ''}</small>
                  </div>
                </div>
                {computed.preLusTotal != null && computed.postLusTotal != null && (
                  <div className="lusw-chart" dir="ltr">
                    <ResponsiveContainer width="100%" height={170}>
                      <BarChart
                        data={[
                          { name: 'LUS', pre: computed.preLusTotal, post: computed.postLusTotal },
                          { name: 'IVC/BSA', pre: computed.preIvcMaxBsa ?? 0, post: computed.postIvcMaxBsa ?? 0 },
                        ]}
                        margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                      >
                        <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip formatter={(v: number) => (Number.isInteger(v) ? v : v.toFixed(1))} />
                        <Bar dataKey="pre" name="Pre-HD" fill="#b8c4d6" radius={[6, 6, 0, 0]} isAnimationActive={!reduceMotion} />
                        <Bar dataKey="post" name="Post-HD" fill="#111" radius={[6, 6, 0, 0]} isAnimationActive={!reduceMotion} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
                {(safetyEvents.length > 0 || derivedExtra.exclusions.length > 0) && (
                  <ul className="lusw-checks">
                    {safetyEvents.map((t) => (
                      <li key={t} className="bad">
                        {t}
                      </li>
                    ))}
                    {derivedExtra.exclusions.map((r) => (
                      <li key={r} className="bad">
                        per-protocol: {PRIMARY_EXCLUSION_LABELS[r]}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="lusw-next">
                  <span>نوبت بعدی مطالعه</span>
                  <strong>
                    {upcoming
                      ? `روز ${upcoming.day} — ${new Date(upcoming.date).toLocaleDateString('fa-IR')}${
                          upcoming.overdue ? ' (عقب افتاده)' : upcoming.daysLeft === 0 ? ' (امروز)' : ` (${upcoming.daysLeft} روز دیگر)`
                        }`
                      : enrollment
                        ? 'هر ۵ نقطه‌ی زمانی کامل شده'
                        : '—'}
                  </strong>
                </div>
                {missingFinal.length > 0 && (
                  <p className="form-error">هنوز کامل نشده: {missingFinal.join('، ')}</p>
                )}
                <button
                  type="submit"
                  className="lusw-save"
                  onClick={() => setSubmitIntent('final')}
                  disabled={saveState === 'saving'}
                >
                  {saveState === 'saving' ? 'در حال ذخیره…' : 'ذخیره کامل جلسه'}
                </button>
              </div>
      <label>
        Notes
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
            </>
          )}
        </motion.div>
      </AnimatePresence>

      {missingMsg && <p className="form-error" dir="rtl">{missingMsg}</p>}
      {saveState === 'saved' && savedAt && (
        <p className="lusw-saved" dir="rtl">✓ ذخیره شد روی سرور — ساعت {savedAt}</p>
      )}
      {saveState === 'failed' && (
        <p className="form-error" dir="rtl">
          ذخیره روی سرور انجام نشد (احتمالاً اینترنت قطع است). اطلاعات روی همین دستگاه محفوظ است — وقتی وصل شدی دوباره ذخیره کن.
        </p>
      )}
      <div className="lusw-actions" dir="rtl">
        {step > 0 && (
          <button type="button" className="button-secondary" onClick={() => goTo(step - 1)}>
            → قبلی
          </button>
        )}
        {step < 5 && (
          <button type="button" className="button-secondary" onClick={() => void saveStep(step)} disabled={saveState === 'saving'}>
            ذخیره
          </button>
        )}
        {step < 5 && (
          <button type="button" onClick={() => void saveStep(step + 1)} disabled={saveState === 'saving'}>
            {saveState === 'saving' ? 'در حال ذخیره…' : 'ذخیره و مرحله بعد ←'}
          </button>
        )}
        <button type="button" className="button-secondary" onClick={onCancel}>
          بستن
        </button>
      </div>
    </form>
  )
}
