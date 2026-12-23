import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, Legend, XAxis, YAxis } from 'recharts'
import {
  addLusStudySession,
  deleteLusStudySession,
  enrollPatientInLusStudy,
  listAllLusStudySessions,
  listArchivedLusStudySessions,
  listLusStudyEnrollments,
  updateLusStudyEnrollment,
  updateLusStudySession,
} from '../lib/api/lusStudy'
import { LusEnrollmentDetailsForm } from '../components/patient/LusEnrollmentDetailsForm'
import { WITHDRAWAL_LABELS } from '../lib/lusStudyEnrollment'
import { LUS_IVC_AGREEMENT_LABELS } from '../lib/lusStudy'
import { createPatient, listPatients } from '../lib/api/patients'
import { STUDY_DAYS, buildGroupTrendByStudyDay } from '../lib/lusStudy'
import { nextTimePoint, studyDayDate } from '../lib/lusSchedule'
import { downloadCsv } from '../lib/csvExport'
import { matchesSearch } from '../lib/textFilter'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/describeError'
import { useCountUp } from '../hooks/useCountUp'
import { LusStudySessionForm } from '../components/patient/LusStudySessionForm'
import { HeroScene } from '../components/hero/HeroScene'
import type { ArchivedLusSession, LusStudySessionWithPatient } from '../lib/api/lusStudy'
import type { LusStudyEnrollment, LusStudyGroup, LusStudySessionDraft, Patient, PatientCareStatus } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'

const GROUP_LABELS: Record<LusStudyGroup, string> = {
  group1_standard: 'Group 1 — Standard care',
  group2_lus_guided: 'Group 2 — LUS/IVC-guided',
}

function mean(values: number[]): number | null {
  return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null
}

function fmt(n: number | null, digits = 1): string {
  return n == null ? '—' : n.toFixed(digits)
}

interface BedsideTab {
  key: string
  patientId: string
  sessionId: string | null
}

const TABS_KEY = 'nephron.lusBedsideTabs'

function loadTabs(): BedsideTab[] {
  try {
    const raw = window.localStorage.getItem(TABS_KEY)
    const parsed = raw ? (JSON.parse(raw) as BedsideTab[]) : []
    return Array.isArray(parsed) ? parsed.filter((t) => t && typeof t.key === 'string' && typeof t.patientId === 'string') : []
  } catch {
    return []
  }
}

function saveTabs(tabs: BedsideTab[]) {
  try {
    window.localStorage.setItem(TABS_KEY, JSON.stringify(tabs))
  } catch {
    /* ignore */
  }
}

const yn = (v: boolean | null | undefined) => (v == null ? '' : v ? 'Yes' : 'No')
const r = (v: number | null | undefined, d = 2) => (v == null ? '' : Number(v.toFixed(d)))

function exportSessionsCsv(
  sessions: LusStudySessionWithPatient[],
  groupByPatientId: Map<string, LusStudyGroup>,
  enrollmentByPatientId: Map<string, LusStudyEnrollment>
) {
  const headers = [
    'Patient',
    'Group',
    'Session date',
    'Height (cm)',
    'BSA (m2)',
    'Pre-HD weight (kg)',
    'Target weight (kg)',
    'Pre-HD weight above target (kg)',
    'Pre-HD edema',
    'Pre-HD dyspnea',
    'Pre-HD crackles',
    'Pre LUS total (0-36)',
    'Pre IVC max (mm)',
    'Pre IVC min (mm)',
    'Pre IVC resp variation (%)',
    'Pre IVC max/BSA (mm/m2)',
    'Pre SBP',
    'Pre DBP',
    'Residual UOP (mL/day)',
    'Dialysis duration (h)',
    'UF volume (mL)',
    'UF rate (mL/kg/h)',
    'Interdialytic weight gain (kg)',
    'Intradialytic hypotension',
    'Intradialytic muscle cramp',
    'Saline bolus required',
    'UF interruption',
    'Early termination',
    'Post-HD weight (kg)',
    'Weight loss (kg)',
    'Weight loss (%)',
    'Post-HD weight vs dry weight (kg)',
    'Post LUS total (0-36)',
    'LUS change',
    'LUS change (%)',
    'Post IVC max (mm)',
    'Post IVC min (mm)',
    'Post IVC resp variation (%)',
    'Post IVC max/BSA (mm/m2)',
    'IVC max change (mm)',
    'Post SBP',
    'Post DBP',
    'Post-HD edema',
    'Post-HD dyspnea',
    'Post-HD crackles',
    'Investigator volume assessment',
    'Dry weight reassessment needed',
    'Suggested decision',
    'LUS-guided decision',
    'Dry weight adjustment (kg)',
    'Adjustment reason',
    'Safety check',
    'Physician confirmation',
    'Notes',
    // thesis protocol extras
    'Study day',
    'Mid-week session',
    'LUS operator',
    'Operator blinded',
    'Image quality',
    'Post LUS min after HD',
    'Pre HR',
    'Pre RR',
    'Pre SpO2',
    'Pre hepatomegaly',
    'Post HR',
    'Post SpO2',
    'Pre weight deviation from target (%)',
    'Post weight deviation from target (%)',
    'IDWG (% of target)',
    'Pre IVC impression',
    'Post IVC impression',
    'Pre LUS-IVC agreement',
    'Post LUS-IVC agreement',
    'Pre SBP index',
    'Pre DBP index',
    'Pre BP category',
    'Post SBP index',
    'Post DBP index',
    'Post BP category',
    'Intradialytic nadir SBP',
    'Intradialytic nadir DBP',
    'Interdialytic/home SBP',
    'Interdialytic/home DBP',
    'Antihypertensive count',
    'Antihypertensives changed',
    'Antihypertensive change',
    'Planned UF (mL)',
    'Qb (mL/min)',
    'Dialysate Na',
    'Dialysate temp (C)',
    'Intradialytic symptoms',
    'Saline volume (mL)',
    'Hospitalization',
    'Extra dialysis for fluid overload',
    'Adverse event',
    'Urea pre',
    'Urea post',
    'URR (%)',
    'spKt/V',
    'Hb',
    'Albumin',
    'Na',
    'K',
    'NT-proBNP',
    'New target weight (kg)',
    'Adjustment step',
    'BP gate passed',
    'Adjustment implemented',
    // enrollment / baseline
    'Randomization code',
    'Consent date',
    'Child assent',
    'Eligible (all inclusion, no exclusion)',
    'Modality',
    'Vascular access',
    'Sessions/week',
    'Comorbidities',
    'Baseline antihypertensive count',
    'Baseline antihypertensives',
    'Study status',
    'Withdrawal date',
    'Withdrawal reason',
    // confounders & blinding
    'Stratum',
    'Matched pair',
    'Allocated by',
    'Usual HD schedule',
    'Baseline residual urine (mL/day)',
    'Baseline LVEF (%)',
    'Baseline LVH',
    'Baseline pulmonary HTN',
    'Interdialytic interval (h)',
    'Long interval (>=60 h)',
    'Respiratory infection',
    'Fever',
    'Dialysis machine',
    'Co-interventions',
    'DW decided by',
    'Decision-maker saw LUS',
    'Clips saved',
    'Blinded reader',
    'Blinded pre LUS total',
    'Blinded post LUS total',
    'Excluded from per-protocol',
    'Exclusion reasons',
  ]
  const rows = sessions.map((s) => [
    s.patientName ?? '',
    GROUP_LABELS[groupByPatientId.get(s.patientId) as LusStudyGroup] ?? '',
    s.sessionDate,
    s.heightCm ?? '',
    s.bsaM2?.toFixed(2) ?? '',
    s.preHdWeightKg ?? '',
    s.targetWeightKg ?? '',
    s.preHdWeightAboveTargetKg?.toFixed(2) ?? '',
    s.preHdEdema ? 'Yes' : 'No',
    s.preHdDyspnea ? 'Yes' : 'No',
    s.preHdCrackles ? 'Yes' : 'No',
    s.preLusTotal ?? '',
    s.preIvcMaxMm ?? '',
    s.preIvcMinMm ?? '',
    s.preIvcRespVariationPct ?? '',
    s.preIvcMaxBsa?.toFixed(1) ?? '',
    s.preHdSbp ?? '',
    s.preHdDbp ?? '',
    s.residualUrineOutputMl ?? '',
    s.dialysisDurationHours ?? '',
    s.ufVolumeMl ?? '',
    s.ufRateMlKgH?.toFixed(1) ?? '',
    s.interdialyticWeightGainKg?.toFixed(2) ?? '',
    s.intradialyticHypotension ? 'Yes' : 'No',
    s.intradialyticMuscleCramp ? 'Yes' : 'No',
    s.salineBolusRequired ? 'Yes' : 'No',
    s.ufInterruption ? 'Yes' : 'No',
    s.earlyTermination ? 'Yes' : 'No',
    s.postHdWeightKg ?? '',
    s.weightLossKg?.toFixed(2) ?? '',
    s.weightLossPct?.toFixed(1) ?? '',
    s.postHdWeightVsDryKg?.toFixed(2) ?? '',
    s.postLusTotal ?? '',
    s.lusChange ?? '',
    s.lusChangePct?.toFixed(0) ?? '',
    s.postIvcMaxMm ?? '',
    s.postIvcMinMm ?? '',
    s.postIvcRespVariationPct ?? '',
    s.postIvcMaxBsa?.toFixed(1) ?? '',
    s.ivcMaxChangeMm?.toFixed(1) ?? '',
    s.postHdSbp ?? '',
    s.postHdDbp ?? '',
    s.postHdEdema ? 'Yes' : 'No',
    s.postHdDyspnea ? 'Yes' : 'No',
    s.postHdCrackles ? 'Yes' : 'No',
    s.investigatorVolumeAssessment ?? '',
    s.dryWeightReassessmentNeeded ? 'Yes' : 'No',
    s.suggestedDecision ?? '',
    s.lusGuidedDecision ?? '',
    s.dryWeightAdjustmentKg ?? '',
    s.adjustmentReason.join('; '),
    s.safetyCheck ?? '',
    s.physicianConfirmation ?? '',
    s.notes ?? '',
    ...(() => {
      const e = enrollmentByPatientId.get(s.patientId)
      return [
        s.studyDay ?? '',
        yn(s.midWeekSession),
        s.lusOperator ?? '',
        yn(s.operatorBlinded),
        s.lusImageQuality ?? '',
        s.postLusMinutesAfterHd ?? '',
        s.preHdHeartRate ?? '',
        s.preHdRespRate ?? '',
        s.preHdSpo2 ?? '',
        yn(s.preHdHepatomegaly),
        s.postHdHeartRate ?? '',
        s.postHdSpo2 ?? '',
        r(s.preWeightDeviationPct),
        r(s.postWeightDeviationPct),
        r(s.interdialyticWeightGainPct),
        s.preIvcImpression ?? '',
        s.postIvcImpression ?? '',
        s.preLusIvcAgreement ? LUS_IVC_AGREEMENT_LABELS[s.preLusIvcAgreement] : '',
        s.postLusIvcAgreement ? LUS_IVC_AGREEMENT_LABELS[s.postLusIvcAgreement] : '',
        r(s.preSbpIndex, 3),
        r(s.preDbpIndex, 3),
        s.preBpCategory ?? '',
        r(s.postSbpIndex, 3),
        r(s.postDbpIndex, 3),
        s.postBpCategory ?? '',
        s.intradialyticNadirSbp ?? '',
        s.intradialyticNadirDbp ?? '',
        s.interdialyticHomeSbp ?? '',
        s.interdialyticHomeDbp ?? '',
        s.antihypertensiveCount ?? '',
        yn(s.antihypertensiveChanged),
        s.antihypertensiveChangeNote ?? '',
        s.plannedUfMl ?? '',
        s.bloodFlowMlMin ?? '',
        s.dialysateSodium ?? '',
        s.dialysateTempC ?? '',
        s.intradialyticSymptoms.join('; '),
        s.salineVolumeMl ?? '',
        yn(s.hospitalization),
        yn(s.extraDialysisSession),
        s.adverseEventNote ?? '',
        s.labUreaPre ?? '',
        s.labUreaPost ?? '',
        r(s.urrPct, 1),
        r(s.spKtV),
        s.labHb ?? '',
        s.labAlbumin ?? '',
        s.labSodium ?? '',
        s.labPotassium ?? '',
        s.labNtProbnp ?? '',
        r(s.newTargetWeightKg),
        s.adjustmentStep ?? '',
        yn(s.bpGatePassed),
        yn(s.adjustmentImplemented),
        e?.randomizationCode ?? '',
        e?.consentDate ?? '',
        yn(e?.childAssent),
        e ? yn((e.inclusionCriteria?.length ?? 0) >= 5 && (e.exclusionCriteriaPresent?.length ?? 0) === 0) : '',
        e?.dialysisModality ?? '',
        e?.vascularAccess ?? '',
        e?.sessionsPerWeek ?? '',
        (e?.comorbidities ?? []).join('; '),
        e?.baselineAntihypertensiveCount ?? '',
        e?.baselineAntihypertensives ?? '',
        e?.studyStatus ?? '',
        e?.withdrawalDate ?? '',
        e?.withdrawalReason ? WITHDRAWAL_LABELS[e.withdrawalReason] : '',
        e?.stratum ?? '',
        e?.matchedPair ?? '',
        e?.allocatedBy ?? '',
        e?.usualHdSchedule ?? '',
        e?.baselineResidualUrineMl ?? '',
        e?.baselineLvefPct ?? '',
        yn(e?.baselineLvh),
        yn(e?.baselinePulmonaryHtn),
        r(s.interdialyticIntervalHours, 1),
        yn(s.longInterdialyticInterval),
        yn(s.currentRespInfection),
        yn(s.fever),
        s.dialysisMachine ?? '',
        s.cointerventions.join('; '),
        s.dwDecidedBy ?? '',
        yn(s.decisionMakerSawLus),
        yn(s.clipsSaved),
        s.blindedReader ?? '',
        s.blindedPreLusTotal ?? '',
        s.blindedPostLusTotal ?? '',
        yn(s.excludedFromPrimary),
        s.exclusionReasons.join('; '),
      ]
    })(),
  ])
  downloadCsv(`lus-study-sessions-${new Date().toISOString().slice(0, 10)}.csv`, headers, rows)
}

export function ThesisFormPage() {
  const navigate = useNavigate()
  const [sessions, setSessions] = useState<LusStudySessionWithPatient[]>([])
  const [archived, setArchived] = useState<ArchivedLusSession[]>([])
  const [showArchive, setShowArchive] = useState(false)
  const [enrollments, setEnrollments] = useState<LusStudyEnrollment[]>([])
  const [patients, setPatients] = useState<Patient[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')

  const [enrollPatientId, setEnrollPatientId] = useState('')
  const [enrollGroup, setEnrollGroup] = useState<LusStudyGroup>('group1_standard')
  const [enrollNotes, setEnrollNotes] = useState('')
  const [enrolling, setEnrolling] = useState(false)
  const [showNewPatientForm, setShowNewPatientForm] = useState(false)
  const [newPatientName, setNewPatientName] = useState('')
  const [newPatientCareStatus, setNewPatientCareStatus] = useState<PatientCareStatus>('outpatient')
  const [creatingPatient, setCreatingPatient] = useState(false)
  const [logPatientId, setLogPatientId] = useState('')
  const [showEnrollmentDetails, setShowEnrollmentDetails] = useState(false)
  const logSessionCardRef = useRef<HTMLDivElement>(null)
  const bedsideRef = useRef<HTMLElement>(null)

  // Several patients can be open at once (one tab each) — e.g. four children
  // starting dialysis together: baseline data and scans for all of them, then
  // the post-HD scans as each finishes. Open tabs survive a reload; what is
  // typed in each tab is kept by the form's own on-device draft.
  const [tabs, setTabs] = useState<BedsideTab[]>(() => loadTabs())
  const [activeTab, setActiveTab] = useState<string | null>(() => loadTabs()[0]?.key ?? null)
  useEffect(() => saveTabs(tabs), [tabs])

  function openTab(patientId: string, sessionId: string | null) {
    setError(null)
    const key = `${patientId}:${sessionId ?? 'new'}`
    setTabs((prev) => (prev.some((t) => t.key === key) ? prev : [...prev, { key, patientId, sessionId }]))
    setActiveTab(key)
    setLogPatientId(patientId)
    window.setTimeout(() => bedsideRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  function closeTab(key: string) {
    const remaining = tabsRef.current.filter((t) => t.key !== key)
    setTabs((prev) => prev.filter((t) => t.key !== key))
    setActiveTab((cur) => (cur === key ? remaining[remaining.length - 1]?.key ?? null : cur))
  }

  function handleEditSession(session: LusStudySessionWithPatient) {
    openTab(session.patientId, session.id)
  }

  useEffect(() => {
    Promise.all([listAllLusStudySessions(), listLusStudyEnrollments(), listPatients()])
      .then(([s, e, p]) => {
        setSessions(s)
        setEnrollments(e)
        setPatients(p)
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load study data'))
      .finally(() => setLoading(false))
    listArchivedLusStudySessions()
      .then(setArchived)
      .catch(() => setArchived([]))
  }, [])

  const groupByPatientId = useMemo(() => new Map(enrollments.map((e) => [e.patientId, e.studyGroup])), [enrollments])
  const enrollmentByPatientId = useMemo(() => new Map(enrollments.map((e) => [e.patientId, e])), [enrollments])
  const patientsById = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients])
  const enrolledPatientIds = useMemo(() => new Set(enrollments.map((e) => e.patientId)), [enrollments])
  const unenrolledPatients = useMemo(
    () => [...patients].filter((p) => !enrolledPatientIds.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [patients, enrolledPatientIds]
  )
  const enrolledPatients = useMemo(
    () => [...patients].filter((p) => enrolledPatientIds.has(p.id)).sort((a, b) => a.name.localeCompare(b.name)),
    [patients, enrolledPatientIds]
  )
  const logPatient = logPatientId ? patientsById.get(logPatientId) : undefined
  const logEnrollment = logPatientId ? enrollments.find((e) => e.patientId === logPatientId) : undefined

  async function handleCreatePatient() {
    if (!newPatientName.trim()) return
    setCreatingPatient(true)
    setError(null)
    try {
      const patient = await createPatient({ name: newPatientName.trim(), careStatus: newPatientCareStatus })
      setPatients((prev) => [...prev, patient])
      setEnrollPatientId(patient.id)
      setNewPatientName('')
      setShowNewPatientForm(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create patient')
    } finally {
      setCreatingPatient(false)
    }
  }

  async function handleEnroll() {
    if (!enrollPatientId) return
    setEnrolling(true)
    setError(null)
    try {
      const e = await enrollPatientInLusStudy({
        patientId: enrollPatientId,
        studyGroup: enrollGroup,
        enrollmentDate: new Date().toISOString().slice(0, 10),
        notes: enrollNotes || null,
      })
      setEnrollments((prev) => [...prev, e])
      setLogPatientId(enrollPatientId)
      setEnrollPatientId('')
      setEnrollNotes('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to enroll patient')
    } finally {
      setEnrolling(false)
    }
  }

  async function handleSaveSession(tab: BedsideTab, draft: LusStudySessionDraft, opts?: { keepOpen?: boolean }): Promise<boolean> {
    try {
      // the tab may have got its session id from an earlier per-step save
      const sessionId = tabsRef.current.find((t) => t.key === tab.key)?.sessionId ?? tab.sessionId
      if (sessionId) {
        const updated = await updateLusStudySession(sessionId, draft)
        setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)))
      } else {
        const created = await addLusStudySession(draft)
        setSessions((prev) => [created, ...prev])
        tabsRef.current = tabsRef.current.map((t) => (t.key === tab.key ? { ...t, sessionId: created.id } : t))
        setTabs((prev) => prev.map((t) => (t.key === tab.key ? { ...t, sessionId: created.id } : t)))
      }
      if (!opts?.keepOpen) closeTab(tab.key)
      return true
    } catch (err) {
      setError(describeError(err, 'Failed to save session — check your connection and try again'))
      return false
    }
  }

  async function handleDeleteSession(id: string) {
    try {
      await deleteLusStudySession(id)
      setSessions((prev) => prev.filter((s) => s.id !== id))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete session')
    }
  }

  const bySessionGroup = useMemo(() => {
    const groups: Record<LusStudyGroup, LusStudySessionWithPatient[]> = { group1_standard: [], group2_lus_guided: [] }
    for (const s of sessions) {
      const g = groupByPatientId.get(s.patientId)
      if (g) groups[g].push(s)
    }
    return groups
  }, [sessions, groupByPatientId])

  const dayTrend = useMemo(() => buildGroupTrendByStudyDay(sessions, groupByPatientId), [sessions, groupByPatientId])
  const hasDayTrend = dayTrend.some((p) => p.g1Post != null || p.g2Post != null)

  const todayIso = new Date().toISOString().slice(0, 10)
  const schedule = useMemo(
    () =>
      enrollments
        .filter((e) => (e.studyStatus ?? 'active') === 'active')
        .map((e) => {
          const done = sessions
            .filter((s) => s.patientId === e.patientId && s.postHdWeightKg != null && s.studyDay != null)
            .map((s) => s.studyDay as number)
          return {
            e,
            name: patientsById.get(e.patientId)?.name ?? '—',
            done,
            next: nextTimePoint(e.enrollmentDate, done, todayIso),
          }
        })
        .sort((a, b) => (a.next?.date ?? '9999').localeCompare(b.next?.date ?? '9999')),
    [enrollments, sessions, patientsById, todayIso]
  )

  const visibleSessions = sessions.filter((s) => matchesSearch([s.patientName, s.notes, s.sessionDate], search))

  const g1 = bySessionGroup.group1_standard.filter((s) => s.postLusTotal != null)
  const g2 = bySessionGroup.group2_lus_guided.filter((s) => s.postLusTotal != null)
  const decreaseCount = bySessionGroup.group2_lus_guided.filter((s) => s.lusGuidedDecision === 'decrease').length
  const increaseCount = bySessionGroup.group2_lus_guided.filter((s) => s.lusGuidedDecision === 'increase').length
  const g2Complete = bySessionGroup.group2_lus_guided.filter((s) => s.postHdWeightKg != null).length
  const g1MeanPostLus = mean(g1.map((s) => s.postLusTotal as number))
  const g2MeanPostLus = mean(g2.map((s) => s.postLusTotal as number))
  const g1MeanPreLus = mean(g1.map((s) => s.preLusTotal as number).filter((v) => v != null))
  const g2MeanPreLus = mean(g2.map((s) => s.preLusTotal as number).filter((v) => v != null))
  const g1MeanChange = mean(g1.map((s) => s.lusChange as number).filter((v) => v != null))
  const g2MeanChange = mean(g2.map((s) => s.lusChange as number).filter((v) => v != null))
  const lusBarMax = Math.max(1, ...[g1MeanPreLus, g1MeanPostLus, g2MeanPreLus, g2MeanPostLus].filter((v): v is number => v != null)) * 1.15
  const barPct = (v: number | null) => (v == null ? 0 : Math.min(100, Math.round((v / lusBarMax) * 100)))

  const enrolledDisplay = useCountUp(enrollments.length)
  const sessionsDisplay = useCountUp(sessions.length)
  const g1MeanDisplay = useCountUp(g1MeanPostLus ?? 0)
  const g2MeanDisplay = useCountUp(g2MeanPostLus ?? 0)

  if (loading) return <NephronLoader />

  return (
    <div className="np-page">
      <button type="button" className="np-backlink" onClick={() => navigate(-1)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round">
          <path d="m15 6-6 6 6 6" />
        </svg>
        Back
      </button>

      <section className="np-hero th-hero np-fade">
        <HeroScene scene="jga" page="thesis" className="hero-scene" />
        <div className="hero-scrim" />
        <div className="np-hrow">
          <div className="np-txt">
            <span className="np-eyebrow" style={{ color: '#7FD4FF' }}>
              THESIS DATA COLLECTION
            </span>
            <h1 style={{ lineHeight: 1.2 }}>LUS Volume-Assessment Study</h1>
            <p className="np-sub">
              Study-level view: every session across patients, and Group 1 vs Group 2. Log sessions from each
              patient's own "LUS Study" tab.
            </p>
          </div>
          <svg className="np-art th-us" viewBox="0 0 350 120" fill="none" aria-hidden="true">
            <defs>
              <clipPath id="th-sec">
                <path d="M175 6 70 116h210z" />
              </clipPath>
            </defs>
            <path d="M175 6 70 116h210z" fill="#0E1E3E" />
            <g clipPath="url(#th-sec)">
              <path d="M90 40h170" stroke="#5E7BB0" strokeWidth={3} opacity={0.7} />
              <path d="M95 62h160" stroke="#4A6496" strokeWidth={2} opacity={0.45} />
              <path d="M150 40V120" stroke="#DCE8FF" strokeWidth={5} className="th-bline" />
              <path d="M188 40V120" stroke="#DCE8FF" strokeWidth={5} className="th-bline" style={{ animationDelay: '.6s' }} />
              <path d="M222 40V120" stroke="#DCE8FF" strokeWidth={5} className="th-bline" style={{ animationDelay: '1.2s' }} />
              <path d="M175 6v114" stroke="#7FD4FF" strokeWidth={1.5} opacity={0.6} className="th-sweep" />
            </g>
            <text x="292" y="112" fill="#7F93B8" fontSize="10" fontFamily="Plus Jakarta Sans">
              B-lines
            </text>
          </svg>
        </div>
      </section>

      <div className="th-sgrid">
        <div className="th-sbox np-fade" style={{ animationDelay: '.08s' }}>
          <b>{Math.round(enrolledDisplay ?? 0)}</b>
          <span className="np-small">Patients enrolled</span>
        </div>
        <div className="th-sbox np-fade" style={{ animationDelay: '.12s' }}>
          <b>{Math.round(sessionsDisplay ?? 0)}</b>
          <span className="np-small">Sessions logged</span>
        </div>
        <div className="th-sbox np-fade" style={{ animationDelay: '.16s' }}>
          <b>{g1.length ? fmt(g1MeanDisplay) : '—'}</b>
          <span className="np-small">Group 1 mean post-HD LUS</span>
        </div>
        <div className="th-sbox np-fade" style={{ animationDelay: '.2s' }}>
          <b>{g2.length ? fmt(g2MeanDisplay) : '—'}</b>
          <span className="np-small">Group 2 mean post-HD LUS</span>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}

      <div className="np-grid2">
        <section className="np-card np-fade" style={{ animationDelay: '.14s' }}>
          <h2>Group comparison</h2>

          {g1.length > 0 && (
            <>
              <div className="np-head">
                <b style={{ fontSize: 13 }}>{GROUP_LABELS.group1_standard}</b>
                <span className="np-small">{g1.length} complete session{g1.length === 1 ? '' : 's'}</span>
              </div>
              <div className="th-cmp">
                <span className="np-small">Pre-HD</span>
                <div className="th-tr">
                  <i style={{ width: `${barPct(g1MeanPreLus)}%`, background: '#9CB8E8', animationDelay: '.3s' }} />
                </div>
                <b>{fmt(g1MeanPreLus)}</b>
                <span className="np-small">Post-HD</span>
                <div className="th-tr">
                  <i style={{ width: `${barPct(g1MeanPostLus)}%`, background: 'var(--accent)', animationDelay: '.5s' }} />
                </div>
                <b>{fmt(g1MeanPostLus)}</b>
              </div>
              {g1MeanChange != null && (
                <span className="np-tag" style={{ alignSelf: 'flex-start', fontSize: 12, color: '#17663A', background: '#DDF3E6', padding: '4px 10px' }}>
                  Mean change {g1MeanChange > 0 ? '+' : ''}
                  {g1MeanChange.toFixed(1)}
                </span>
              )}
              <div style={{ height: 1, background: '#EDF1F7' }} />
            </>
          )}

          <div className="np-head">
            <b style={{ fontSize: 13 }}>{GROUP_LABELS.group2_lus_guided}</b>
            <span className="np-small">{g2.length > 0 ? `${g2.length} complete session${g2.length === 1 ? '' : 's'}` : 'No complete sessions'}</span>
          </div>
          {g2.length > 0 && (
            <>
              <div className="th-cmp">
                <span className="np-small">Pre-HD</span>
                <div className="th-tr">
                  <i style={{ width: `${barPct(g2MeanPreLus)}%`, background: '#9CB8E8', animationDelay: '.3s' }} />
                </div>
                <b>{fmt(g2MeanPreLus)}</b>
                <span className="np-small">Post-HD</span>
                <div className="th-tr">
                  <i style={{ width: `${barPct(g2MeanPostLus)}%`, background: 'var(--accent)', animationDelay: '.5s' }} />
                </div>
                <b>{fmt(g2MeanPostLus)}</b>
              </div>
              {g2MeanChange != null && (
                <span className="np-tag" style={{ alignSelf: 'flex-start', fontSize: 12, color: '#17663A', background: '#DDF3E6', padding: '4px 10px' }}>
                  Mean change {g2MeanChange > 0 ? '+' : ''}
                  {g2MeanChange.toFixed(1)}
                </span>
              )}
            </>
          )}

          <div style={{ overflowX: 'auto' }}>
            <table className="th-tbl">
              <thead>
                <tr>
                  <th></th>
                  <th>{GROUP_LABELS.group1_standard}</th>
                  <th>{GROUP_LABELS.group2_lus_guided}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>Sessions (complete)</td>
                  <td>{g1.length}</td>
                  <td>{g2.length}</td>
                </tr>
                <tr>
                  <td>Mean pre-HD LUS</td>
                  <td>{fmt(g1MeanPreLus)}</td>
                  <td>{fmt(g2MeanPreLus)}</td>
                </tr>
                <tr>
                  <td>Mean post-HD LUS</td>
                  <td>{fmt(g1MeanPostLus)}</td>
                  <td>{fmt(g2MeanPostLus)}</td>
                </tr>
                <tr>
                  <td>Mean LUS change</td>
                  <td>{fmt(g1MeanChange)}</td>
                  <td>{fmt(g2MeanChange)}</td>
                </tr>
                <tr>
                  <td>Mean weight loss (%)</td>
                  <td>{fmt(mean(g1.map((s) => s.weightLossPct as number).filter((v) => v != null)))}</td>
                  <td>{fmt(mean(g2.map((s) => s.weightLossPct as number).filter((v) => v != null)))}</td>
                </tr>
                <tr>
                  <td>Mean post-HD weight deviation from target (%)</td>
                  <td>{fmt(mean(g1.map((s) => s.postWeightDeviationPct as number).filter((v) => v != null)))}</td>
                  <td>{fmt(mean(g2.map((s) => s.postWeightDeviationPct as number).filter((v) => v != null)))}</td>
                </tr>
                <tr>
                  <td>Mean pre-HD SBP index (SBP / AAP stage-1 cut)</td>
                  <td>{fmt(mean(g1.map((s) => s.preSbpIndex as number).filter((v) => v != null)), 2)}</td>
                  <td>{fmt(mean(g2.map((s) => s.preSbpIndex as number).filter((v) => v != null)), 2)}</td>
                </tr>
                <tr>
                  <td>LUS–IVC discordance (post-HD)</td>
                  {[g1, g2].map((g, i) => {
                    const rated = g.filter((s) => s.postLusIvcAgreement != null)
                    const disc = rated.filter((s) => !String(s.postLusIvcAgreement).startsWith('concordant')).length
                    return <td key={i}>{rated.length ? `${disc}/${rated.length}` : '—'}</td>
                  })}
                </tr>
                <tr>
                  <td>Intradialytic hypotension rate</td>
                  <td>{g1.length ? `${((g1.filter((s) => s.intradialyticHypotension).length / g1.length) * 100).toFixed(0)}%` : '—'}</td>
                  <td>{g2.length ? `${((g2.filter((s) => s.intradialyticHypotension).length / g2.length) * 100).toFixed(0)}%` : '—'}</td>
                </tr>
                <tr>
                  <td>Muscle cramp rate</td>
                  <td>{g1.length ? `${((g1.filter((s) => s.intradialyticMuscleCramp).length / g1.length) * 100).toFixed(0)}%` : '—'}</td>
                  <td>{g2.length ? `${((g2.filter((s) => s.intradialyticMuscleCramp).length / g2.length) * 100).toFixed(0)}%` : '—'}</td>
                </tr>
                <tr>
                  <td>Patients withdrawn</td>
                  {(['group1_standard', 'group2_lus_guided'] as LusStudyGroup[]).map((g) => (
                    <td key={g}>{enrollments.filter((e) => e.studyGroup === g && e.studyStatus === 'withdrawn').length}</td>
                  ))}
                </tr>
                <tr>
                  <td>Dry weight decreased / increased (Group 2 process)</td>
                  <td>—</td>
                  <td>
                    {decreaseCount} / {increaseCount} of {g2Complete} sessions
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <div className="np-stack">
          <section className="np-card np-fade" style={{ animationDelay: '.2s' }}>
            <div className="np-head">
              <h2>Enroll a patient</h2>
              <button type="button" className="link-button" onClick={() => setShowNewPatientForm((v) => !v)}>
                {showNewPatientForm ? 'Cancel' : '+ New patient'}
              </button>
            </div>

            {showNewPatientForm && (
              <div className="np-f2">
                <div className="np-field">
                  <label htmlFor="th-new-name">Name</label>
                  <input
                    id="th-new-name"
                    value={newPatientName}
                    onChange={(e) => setNewPatientName(e.target.value)}
                    placeholder="Patient name"
                  />
                </div>
                <div className="np-field">
                  <label htmlFor="th-new-status">Care status</label>
                  <select
                    id="th-new-status"
                    value={newPatientCareStatus}
                    onChange={(e) => setNewPatientCareStatus(e.target.value as PatientCareStatus)}
                  >
                    <option value="outpatient">Outpatient (e.g. dialysis-only, not admitted)</option>
                    <option value="inpatient">Inpatient</option>
                  </select>
                </div>
                <button
                  type="button"
                  className="np-btn sm"
                  style={{ gridColumn: '1 / -1', justifySelf: 'start' }}
                  disabled={!newPatientName.trim() || creatingPatient}
                  onClick={() => void handleCreatePatient()}
                >
                  {creatingPatient ? 'Adding…' : 'Add patient'}
                </button>
              </div>
            )}

            {unenrolledPatients.length === 0 ? (
              <span className="np-small">
                {patients.length === 0 ? 'Add a patient above first.' : 'Every patient is already enrolled — add a new one above.'}
              </span>
            ) : (
              <>
                <div className="np-field">
                  <label htmlFor="th-enroll-patient">Patient</label>
                  <select id="th-enroll-patient" value={enrollPatientId} onChange={(e) => setEnrollPatientId(e.target.value)}>
                    <option value="">Choose a patient…</option>
                    {unenrolledPatients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="np-small" style={{ fontWeight: 600 }}>
                  Study group
                </span>
                <div className="np-seg">
                  <button
                    type="button"
                    className={enrollGroup === 'group1_standard' ? 'on' : ''}
                    onClick={() => setEnrollGroup('group1_standard')}
                  >
                    Group 1 · Standard
                  </button>
                  <button
                    type="button"
                    className={enrollGroup === 'group2_lus_guided' ? 'on' : ''}
                    onClick={() => setEnrollGroup('group2_lus_guided')}
                  >
                    Group 2 · LUS/IVC
                  </button>
                </div>
                <div className="np-field">
                  <label htmlFor="th-enroll-notes">Notes</label>
                  <textarea
                    id="th-enroll-notes"
                    rows={2}
                    value={enrollNotes}
                    onChange={(e) => setEnrollNotes(e.target.value)}
                    placeholder="Consent, randomization reference, etc."
                  />
                </div>
                <button type="button" className="np-btn" disabled={!enrollPatientId || enrolling} onClick={() => void handleEnroll()}>
                  {enrolling ? 'Enrolling…' : 'Enroll patient'}
                </button>
              </>
            )}
          </section>

          <section className="np-card np-fade" ref={logSessionCardRef} style={{ animationDelay: '.26s' }}>
            <h2>Log a session</h2>
            {enrolledPatients.length === 0 ? (
              <span className="np-small">Enroll a patient above first.</span>
            ) : (
              <>
                <div className="np-field">
                  <label htmlFor="th-log-patient">Patient</label>
                  <select
                    id="th-log-patient"
                    value={logPatientId}
                    onChange={(e) => setLogPatientId(e.target.value)}
                  >
                    <option value="">Choose a patient…</option>
                    {enrolledPatients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({GROUP_LABELS[groupByPatientId.get(p.id) as LusStudyGroup]})
                      </option>
                    ))}
                  </select>
                </div>
                {logPatient && logEnrollment && (
                  <>
                    <button type="button" className="link-button" style={{ alignSelf: 'flex-start' }} onClick={() => setShowEnrollmentDetails((v) => !v)}>
                      {showEnrollmentDetails ? 'Hide enrollment details' : 'Enrollment details — eligibility, baseline, withdrawal'}
                    </button>
                    {showEnrollmentDetails && (
                      <LusEnrollmentDetailsForm
                        key={logEnrollment.id}
                        enrollment={logEnrollment}
                        onCancel={() => setShowEnrollmentDetails(false)}
                        onSaved={async (draft) => {
                          try {
                            const updated = await updateLusStudyEnrollment(logEnrollment.id, draft)
                            setEnrollments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)))
                            setShowEnrollmentDetails(false)
                          } catch (err) {
                            setError(describeError(err, 'Failed to save enrollment details'))
                          }
                        }}
                      />
                    )}
                  </>
                )}
                {logPatient && logEnrollment && (
                  <button type="button" className="np-btn" onClick={() => openTab(logPatient.id, null)}>
                    باز کردن فرم جلسه‌ی جدید در یک تب
                  </button>
                )}
              </>
            )}
          </section>
        </div>
      </div>

      <section className="np-card np-fade lusb-section" ref={bedsideRef} style={{ animationDelay: '.28s' }} dir="rtl">
        <div className="np-head">
          <h2>بالین بیمار — فرم‌های باز</h2>
          <span className="np-small">برای هر بیمار یک تب؛ بین تب‌ها جابه‌جا شو، چیزی پاک نمی‌شود</span>
        </div>

        <div className="lusb-tabbar" role="tablist">
          {tabs.map((t) => {
            const p = patientsById.get(t.patientId)
            const g = groupByPatientId.get(t.patientId)
            const firstName = (p?.name ?? '—').split(' ').slice(0, 2).join(' ')
            return (
              <div key={t.key} className={`lusb-tab${t.key === activeTab ? ' lusb-tab--on' : ''}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={t.key === activeTab}
                  onClick={() => {
                    setActiveTab(t.key)
                    setLogPatientId(t.patientId)
                  }}
                >
                  <i className={g === 'group2_lus_guided' ? 'lusb-dot lusb-dot--int' : 'lusb-dot'} />
                  {firstName}
                  <small>{t.sessionId ? 'ادامه' : 'جدید'}</small>
                </button>
                <button type="button" className="lusb-close" aria-label="بستن تب" onClick={() => closeTab(t.key)}>
                  ×
                </button>
              </div>
            )
          })}
          <select
            className="lusb-add"
            value=""
            onChange={(e) => {
              if (e.target.value) openTab(e.target.value, null)
            }}
            aria-label="افزودن بیمار"
          >
            <option value="">+ بیمار</option>
            {enrolledPatients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        {(() => {
          const unfinished = sessions.filter(
            (s) => s.postHdWeightKg == null && !tabs.some((t) => t.sessionId === s.id) && enrolledPatientIds.has(s.patientId)
          )
          return unfinished.length > 0 ? (
            <div className="lusb-unfinished">
              <span>جلسات ناتمام (منتظر سونوی بعد از دیالیز):</span>
              {unfinished.map((s) => (
                <button key={s.id} type="button" className="lusw-dot" onClick={() => openTab(s.patientId, s.id)}>
                  {s.patientName ?? '—'} · {toShamsi(s.sessionDate)}
                </button>
              ))}
            </div>
          ) : null
        })()}

        {tabs.length === 0 && (
          <span className="np-small">از «+ بیمار» یا از «Log a session» یک بیمار را باز کن.</span>
        )}

        {tabs.map((t) => {
          const p = patientsById.get(t.patientId)
          const enr = enrollments.find((e) => e.patientId === t.patientId)
          if (!p || !enr) {
            return t.key === activeTab ? (
              <p key={t.key} className="np-small">
                این بیمار دیگر در مطالعه ثبت‌نام ندارد — تب را ببند.
              </p>
            ) : null
          }
          const ps = sessions.filter((s) => s.patientId === t.patientId)
          return (
            <div key={t.key} hidden={t.key !== activeTab}>
              <LusStudySessionForm
                patientId={p.id}
                studyGroup={enr.studyGroup}
                patientAge={p.age}
                patientSex={p.sex}
                patientDob={p.dob}
                underlyingDisease={p.underlyingDisease}
                dialysisStartDate={p.dialysisStartDate}
                defaultHeightCm={p.height}
                defaultWeightKg={p.weight}
                defaultTargetWeightKg={ps[0]?.targetWeightKg ?? p.weight}
                previousPostHdWeightKg={ps[0]?.postHdWeightKg}
                previousAntihypertensives={ps.find((x) => x.id !== t.sessionId)?.antihypertensives ?? null}
                existing={t.sessionId ? ps.find((s) => s.id === t.sessionId) ?? null : null}
                enrollment={enr}
                completedStudyDays={ps
                  .filter((x) => x.id !== t.sessionId && x.postHdWeightKg != null && x.studyDay != null)
                  .map((x) => x.studyDay as number)}
                onSaved={(draft, opts) => handleSaveSession(t, draft, opts)}
                onSaveEnrollment={async (d) => {
                  try {
                    const updated = await updateLusStudyEnrollment(enr.id, d)
                    setEnrollments((prev) => prev.map((e) => (e.id === updated.id ? updated : e)))
                    return true
                  } catch {
                    return false
                  }
                }}
                onCancel={() => closeTab(t.key)}
              />
            </div>
          )
        })}
      </section>

      <section className="np-card np-fade" style={{ animationDelay: '.3s' }}>
        <div className="np-head">
          <h2>مقایسه گروه شاهد و مداخله بر اساس روز مطالعه</h2>
          <span className="np-small">میانگین نمره LUS (۰–۳۶) در روزهای ۱، ۱۵، ۳۰، ۴۵ و ۶۰ — خط پر: بعد از دیالیز، خط‌چین: قبل از دیالیز</span>
        </div>
        {!hasDayTrend ? (
          <span className="np-small">هنوز جلسه‌ی کاملی با «روز مطالعه» ثبت نشده است.</span>
        ) : (
          <>
            <div style={{ width: '100%', height: 300 }} dir="ltr">
              <ResponsiveContainer>
                <LineChart data={dayTrend} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="day" tick={{ fontSize: 11 }} tickFormatter={(d: number) => `Day ${d}`} />
                  <YAxis domain={[0, 'auto']} tick={{ fontSize: 11 }} allowDecimals={false} />
                  <Tooltip labelFormatter={(d) => `Day ${d}`} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="g1Post" name="Control · post-HD" stroke="#8a97ab" strokeWidth={2.5} connectNulls dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="g2Post" name="Intervention · post-HD" stroke="#111" strokeWidth={2.5} connectNulls dot={{ r: 4 }} />
                  <Line type="monotone" dataKey="g1Pre" name="Control · pre-HD" stroke="#8a97ab" strokeDasharray="5 4" connectNulls dot={false} />
                  <Line type="monotone" dataKey="g2Pre" name="Intervention · pre-HD" stroke="#111" strokeDasharray="5 4" connectNulls dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>روز</th>
                    <th>شاهد (n)</th>
                    <th>مداخله (n)</th>
                  </tr>
                </thead>
                <tbody>
                  {dayTrend.map((p) => (
                    <tr key={p.day}>
                      <td>{p.day}</td>
                      <td>
                        {fmt(p.g1Pre)} → {fmt(p.g1Post)} ({p.g1N})
                      </td>
                      <td>
                        {fmt(p.g2Pre)} → {fmt(p.g2Post)} ({p.g2N})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="np-card np-fade" style={{ animationDelay: '.32s' }}>
        <div className="np-head">
          <h2>زمان‌بندی سونوگرافی‌های بعدی</h2>
          <span className="np-small">روز ۱ = تاریخ ثبت‌نام؛ ✓ = جلسه‌ی کامل ثبت شده</span>
        </div>
        {schedule.length === 0 ? (
          <span className="np-small">بیمار فعالی در مطالعه ثبت‌نام نشده است.</span>
        ) : (
          <div className="lusw-schedule">
            {schedule.map(({ e, name, done, next }) => (
              <div key={e.id} className="lusw-sched-row">
                <div className="lusw-sched-head">
                  <Link to={`/patients/${e.patientId}`}>{name}</Link>
                  <span className={e.studyGroup === 'group2_lus_guided' ? 'lusw-badge lusw-badge--ok' : 'lusw-badge'}>
                    {e.studyGroup === 'group2_lus_guided' ? 'مداخله' : 'شاهد'}
                  </span>
                </div>
                <div className="lusw-sched-days">
                  {STUDY_DAYS.map((d) => {
                    const date = studyDayDate(e.enrollmentDate, d)
                    const isDone = done.includes(d)
                    const overdue = !isDone && date < todayIso
                    return (
                      <span key={d} className={`lusw-day${isDone ? ' lusw-day--done' : ''}${overdue ? ' lusw-day--late' : ''}${next?.day === d ? ' lusw-day--next' : ''}`}>
                        <b>{isDone ? '✓' : d}</b>
                        <small>{toShamsi(date)}</small>
                      </span>
                    )
                  })}
                </div>
                <span className="np-small">
                  {next
                    ? `نوبت بعد: روز ${next.day} — ${toShamsi(next.date)}${next.overdue ? ' (عقب افتاده)' : next.daysLeft === 0 ? ' (امروز)' : ` (${next.daysLeft} روز دیگر)`}`
                    : 'هر ۵ نقطه‌ی زمانی کامل شده'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="np-card np-fade" style={{ animationDelay: '.34s' }}>
        <div className="np-head">
          <h2>All sessions</h2>
          <button type="button" className="link-button" onClick={() => exportSessionsCsv(sessions, groupByPatientId, enrollmentByPatientId)}>
            Export CSV (all fields)
          </button>
        </div>
        <div className="np-search" style={{ maxWidth: 360 }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <label className="np-sr" htmlFor="th-search">
            Search sessions
          </label>
          <input id="th-search" placeholder="Search sessions…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {visibleSessions.length === 0 ? (
          <span className="np-small">No sessions logged yet — start from a patient's "LUS Study" tab.</span>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="th-tbl">
              <thead>
                <tr>
                  <th>Patient</th>
                  <th>Group</th>
                  <th>Date</th>
                  <th>Pre/Post LUS</th>
                  <th>Weight loss</th>
                  <th>Decision</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {visibleSessions.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <Link to={`/patients/${s.patientId}`}>{s.patientName ?? 'Unknown'}</Link>
                    </td>
                    <td>{GROUP_LABELS[groupByPatientId.get(s.patientId) as LusStudyGroup] ?? '—'}</td>
                    <td>{toShamsi(s.sessionDate)}</td>
                    <td>
                      {s.preLusTotal ?? '—'} → {s.postLusTotal ?? '—'}
                    </td>
                    <td>{s.weightLossKg != null ? `${s.weightLossKg.toFixed(2)} kg` : '—'}</td>
                    <td>{s.lusGuidedDecision ? s.lusGuidedDecision.replace('_', ' ') : '—'}</td>
                    <td>
                      <button className="link-button" onClick={() => handleEditSession(s)}>
                        Edit
                      </button>
                      <button className="link-button" onClick={() => void handleDeleteSession(s.id)}>
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="np-card np-fade" style={{ animationDelay: '.38s' }}>
        <div className="np-head">
          <h2>آرشیو (داده‌های قبل از شروع رسمی مطالعه)</h2>
          <button type="button" className="link-button" onClick={() => setShowArchive((v) => !v)}>
            {showArchive ? 'بستن' : `نمایش (${archived.length} جلسه)`}
          </button>
        </div>
        <span className="np-small">
          این جلسات پاک نشده‌اند؛ فقط از نمودارها، مقایسه‌ی گروه‌ها و خروجی CSV اصلی کنار گذاشته شده‌اند.
        </span>
        {showArchive && archived.length > 0 && (
          <>
            <button
              type="button"
              className="link-button"
              onClick={() => exportSessionsCsv(archived, new Map(), new Map())}
            >
              Export archive CSV
            </button>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Date</th>
                    <th>Pre/Post LUS</th>
                    <th>Label</th>
                  </tr>
                </thead>
                <tbody>
                  {archived.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <Link to={`/patients/${s.patientId}`}>{s.patientName ?? '—'}</Link>
                      </td>
                      <td>{toShamsi(s.sessionDate)}</td>
                      <td>
                        {s.preLusTotal ?? '—'} → {s.postLusTotal ?? '—'}
                      </td>
                      <td>{s.archiveLabel ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  )
}

