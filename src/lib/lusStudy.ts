import type {
  InvestigatorVolumeAssessment,
  IvcImpression,
  LusGuidedDecision,
  LusIvcAgreement,
  LusStudyGroup,
  LusZoneScores,
  SuggestedLusDecision,
} from '../types/domain'
import { assessBloodPressure, bp50thPercentileForAgeSex, type Sex } from './growth'

export const EMPTY_LUS_ZONES: LusZoneScores = {
  r1: null,
  r2: null,
  r3: null,
  r4: null,
  r5: null,
  r6: null,
  l1: null,
  l2: null,
  l3: null,
  l4: null,
  l5: null,
  l6: null,
}

// Body surface area (Mosteller) -- used to normalize IVC diameter the same
// way the reference cohort did (Moussler et al., Pediatr Nephrol 2026),
// since raw IVC millimeters aren't comparable across children of very
// different sizes.
export function bsaMosteller(heightCm: number, weightKg: number): number {
  return Math.sqrt((heightCm * weightKg) / 3600)
}

export function sumLusZones(zones: LusZoneScores): number | null {
  const values = Object.values(zones)
  if (values.some((v) => v == null)) return null
  return values.reduce((sum: number, v) => sum + (v as number), 0)
}

export function pctChange(before: number | null | undefined, after: number | null | undefined): number | null {
  if (before == null || after == null || before === 0) return null
  return ((before - after) / before) * 100
}

// Pre-specified pediatric thresholds for this study. No validated pediatric
// 12-zone LUS cutoff exists yet, so these are derived from the reference
// cohort's own descriptive statistics (12-zone protocol, same population
// type): median pre-HD LUS 7 (IQR 5-9), post-HD 4 (IQR 3-6). A post-HD LUS
// at or above the upper end of that post-HD IQR is treated as residual
// congestion. Revisit these once this study's own Group 1 (non-intervened)
// data accrues, the way Kaysi et al. (Kidney360 2026) derived their 8-zone
// BLS>5 cutoff from Reisinger et al.'s prior validation work rather than
// inventing one from scratch.
export const LUS_CONGESTION_THRESHOLD = 6
export const IVC_LOW_BSA_MM_M2 = 5

export interface LusSessionComputedInput {
  heightCm: number | null
  preHdWeightKg: number | null
  targetWeightKg: number | null
  postHdWeightKg: number | null
  previousPostHdWeightKg: number | null
  ufVolumeMl: number | null
  dialysisDurationHours: number | null
  preLus: LusZoneScores
  postLus: LusZoneScores
  preIvcMaxMm: number | null
  postIvcMaxMm: number | null
  preIvcMinMm: number | null
  postIvcMinMm: number | null
  preIvcRespVariationPct: number | null
  postIvcRespVariationPct: number | null
}

export interface LusSessionComputed {
  bsaM2: number | null
  preHdWeightAboveTargetKg: number | null
  preLusTotal: number | null
  preIvcMaxBsa: number | null
  postIvcMaxBsa: number | null
  interdialyticWeightGainKg: number | null
  ufRateMlKgH: number | null
  weightLossKg: number | null
  weightLossPct: number | null
  postHdWeightVsDryKg: number | null
  postLusTotal: number | null
  lusChange: number | null
  lusChangePct: number | null
  ivcMaxChangeMm: number | null
  ivcMinChangeMm: number | null
  ivcRespVariationChangePct: number | null
}

// Every derived field on a session, computed together so the live preview
// while filling the form and the values actually stored at save time can
// never drift apart. UF rate uses target/dry weight as the denominator,
// matching how the 13 mL/kg/h planning cap in Kaysi et al. is expressed.
export function deriveLusSessionFields(input: LusSessionComputedInput): LusSessionComputed {
  const bsaM2 =
    input.heightCm != null && input.preHdWeightKg != null ? bsaMosteller(input.heightCm, input.preHdWeightKg) : null

  const preLusTotal = sumLusZones(input.preLus)
  const postLusTotal = sumLusZones(input.postLus)

  const preIvcMaxBsa = input.preIvcMaxMm != null && bsaM2 ? input.preIvcMaxMm / bsaM2 : null
  const postIvcMaxBsa = input.postIvcMaxMm != null && bsaM2 ? input.postIvcMaxMm / bsaM2 : null

  const weightLossKg =
    input.preHdWeightKg != null && input.postHdWeightKg != null ? input.preHdWeightKg - input.postHdWeightKg : null
  const weightLossPct = weightLossKg != null && input.preHdWeightKg ? (weightLossKg / input.preHdWeightKg) * 100 : null

  const ufRateMlKgH =
    input.ufVolumeMl != null && input.dialysisDurationHours && input.targetWeightKg
      ? input.ufVolumeMl / input.targetWeightKg / input.dialysisDurationHours
      : null

  return {
    bsaM2,
    preHdWeightAboveTargetKg:
      input.preHdWeightKg != null && input.targetWeightKg != null ? input.preHdWeightKg - input.targetWeightKg : null,
    preLusTotal,
    preIvcMaxBsa,
    postIvcMaxBsa,
    interdialyticWeightGainKg:
      input.preHdWeightKg != null && input.previousPostHdWeightKg != null
        ? input.preHdWeightKg - input.previousPostHdWeightKg
        : null,
    ufRateMlKgH,
    weightLossKg,
    weightLossPct,
    postHdWeightVsDryKg:
      input.postHdWeightKg != null && input.targetWeightKg != null ? input.postHdWeightKg - input.targetWeightKg : null,
    postLusTotal,
    lusChange: preLusTotal != null && postLusTotal != null ? preLusTotal - postLusTotal : null,
    lusChangePct: pctChange(preLusTotal, postLusTotal),
    ivcMaxChangeMm:
      input.postIvcMaxMm != null && input.preIvcMaxMm != null ? input.postIvcMaxMm - input.preIvcMaxMm : null,
    ivcMinChangeMm:
      input.postIvcMinMm != null && input.preIvcMinMm != null ? input.postIvcMinMm - input.preIvcMinMm : null,
    ivcRespVariationChangePct:
      input.postIvcRespVariationPct != null && input.preIvcRespVariationPct != null
        ? input.postIvcRespVariationPct - input.preIvcRespVariationPct
        : null,
  }
}

export interface LusDecisionInput {
  postLusTotal: number | null
  postIvcMaxBsa: number | null
  intradialyticHypotension: boolean
  intradialyticMuscleCramp: boolean
  investigatorVolumeAssessment: InvestigatorVolumeAssessment | null
  // B-lines are not specific to fluid: an active respiratory infection or
  // fever makes the LUS score uninterpretable for dry-weight decisions.
  respiratoryInfectionOrFever?: boolean
  // Protocol BP gate (end-session SBP and DBP >= 50th percentile for age/sex,
  // no IDH); null = unknown.
  bpGatePassed?: boolean | null
  // Study day of this time point (1, 15, 30, 45, 60). Dry-weight reductions
  // are protocol steps only on days 1 and 15 (Kaysi et al., NCT06296160);
  // days 30-60 are observation. null/undefined = not set (no day limit).
  studyDay?: number | null
}

// Time points at which the protocol may reduce the target weight.
export const LUS_REDUCTION_DAYS = [1, 15] as const

export interface LusDecisionSuggestion {
  decision: SuggestedLusDecision
  reasons: string[]
}

// Suggests -- never applies -- a dry-weight direction for the LUS/IVC-
// guided arm (Group 2). Combines LUS (interstitial/extravascular marker)
// with IVC (intravascular marker) because Moussler et al. found the two
// measure discordant compartments in children (no correlation between LUS
// and IVC, r=0.01-0.19); a safety brake (hypotension, cramp, or a
// hypovolemia impression) always wins and routes to physician review,
// mirroring the safety gate in Kaysi et al. (Kidney360 2026) -- physician
// confirmation (see the session's physicianConfirmation field) is still
// required before any change is actually made.
export function suggestLusGuidedDecision(input: LusDecisionInput): LusDecisionSuggestion {
  const unstable =
    input.intradialyticHypotension ||
    input.intradialyticMuscleCramp ||
    input.investigatorVolumeAssessment === 'possible_hypovolemia'

  if (input.respiratoryInfectionOrFever) {
    return {
      decision: 'review',
      reasons: [
        'Respiratory infection / fever today — B-lines may be infectious, not volume; do not change dry weight on this LUS',
      ],
    }
  }

  const congested = input.postLusTotal != null && input.postLusTotal >= LUS_CONGESTION_THRESHOLD
  const ivcSmall = input.postIvcMaxBsa != null && input.postIvcMaxBsa < IVC_LOW_BSA_MM_M2

  // No lung congestion + small IVC: an isolated small IVC right after
  // ultrafiltration is expected (plasma refill lags) and IVC alone is not a
  // reliable volume marker in children (Torterüe 2017; Hayes & Paglialonga
  // 2019). The target weight is raised only when it comes with clinical signs
  // of intravascular depletion (IDH, cramps, hypovolemia impression) --
  // a post-HD IVC/aorta < 0.8 went with more symptomatic sessions in Haskin
  // 2022. This safety step is allowed at any time point.
  if (!congested && ivcSmall) {
    if (unstable) {
      return {
        decision: 'increase',
        reasons: [
          `Post-HD LUS ${input.postLusTotal ?? '—'} < ${LUS_CONGESTION_THRESHOLD} with a small IVC and signs of hypovolemia (IDH / cramp / clinical impression) — raise the target weight one 1% step (physician confirms)`,
        ],
      }
    }
    return {
      decision: 'no_change',
      reasons: [
        'Low LUS with a small IVC but no clinical sign of hypovolemia — an isolated small IVC after UF is not enough to raise the target weight; recheck pre-HD IVC at the next session',
      ],
    }
  }

  if (unstable) {
    return {
      decision: 'review',
      reasons: [
        'Safety brake: intradialytic hypotension/cramp or a possible-hypovolemia impression -- physician review required before any dry weight change',
      ],
    }
  }

  if (congested && ivcSmall) {
    return {
      decision: 'no_change',
      reasons: ['LUS elevated but IVC small (discordant) — hold dry weight this cycle, reassess sooner than usual'],
    }
  }

  if (congested) {
    if (input.studyDay != null && !(LUS_REDUCTION_DAYS as readonly number[]).includes(input.studyDay)) {
      return {
        decision: 'no_change',
        reasons: [
          `Day ${input.studyDay} is an observation time point — protocol reductions are made only on days 1 and 15 (max two 1% steps); further changes only as standard care by the treating physician`,
        ],
      }
    }
    if (input.bpGatePassed === false) {
      return {
        decision: 'no_change',
        reasons: ['LUS congested but protocol BP gate not passed (end-session SBP or DBP < 50th percentile for age/sex, or IDH) — no reduction this cycle'],
      }
    }
    return {
      decision: 'decrease',
      reasons: [`Post-HD LUS ${input.postLusTotal} ≥ ${LUS_CONGESTION_THRESHOLD} with IVC not small — residual interstitial congestion`],
    }
  }
  return { decision: 'no_change', reasons: ['LUS and IVC both reassuring'] }
}

export interface GroupTrendPoint {
  sessionIndex: number
  group1Mean: number | null
  group1N: number
  group2Mean: number | null
  group2N: number
}

interface TrendableSession {
  patientId: string
  sessionDate: string
  postLusTotal: number | null
}

// Aligns each patient's completed sessions by sequence number (1st, 2nd,
// 3rd... since enrollment) rather than by calendar date, since patients in
// a real pediatric HD panel enroll and are seen on different schedules --
// unlike Kaysi et al.'s fixed day-1/15/30/45/60 protocol. Averaging post-HD
// LUS at each sequence number, per group, reproduces the same kind of
// group-trend comparison (their Figure 4) despite that irregularity.
export function buildGroupPostLusTrend(sessions: TrendableSession[], groupByPatientId: Map<string, LusStudyGroup>): GroupTrendPoint[] {
  const byPatient = new Map<string, TrendableSession[]>()
  for (const s of sessions) {
    if (s.postLusTotal == null) continue
    const list = byPatient.get(s.patientId) ?? []
    list.push(s)
    byPatient.set(s.patientId, list)
  }

  const sequencesByGroup: Record<LusStudyGroup, number[][]> = {
    group1_standard: [],
    group2_lus_guided: [],
  }
  for (const [patientId, list] of byPatient) {
    const group = groupByPatientId.get(patientId)
    if (!group) continue
    const sorted = [...list].sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
    sorted.forEach((s, i) => {
      sequencesByGroup[group][i] = sequencesByGroup[group][i] ?? []
      sequencesByGroup[group][i].push(s.postLusTotal as number)
    })
  }

  const maxLen = Math.max(sequencesByGroup.group1_standard.length, sequencesByGroup.group2_lus_guided.length)
  const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null)

  const points: GroupTrendPoint[] = []
  for (let i = 0; i < maxLen; i++) {
    const g1 = sequencesByGroup.group1_standard[i] ?? []
    const g2 = sequencesByGroup.group2_lus_guided[i] ?? []
    points.push({ sessionIndex: i + 1, group1Mean: mean(g1), group1N: g1.length, group2Mean: mean(g2), group2N: g2.length })
  }
  return points
}

// ---------------------------------------------------------------------------
// Extended thesis variables (proposal objectives 3, 4, 6, 7 + Kaysi et al.)
// ---------------------------------------------------------------------------

// Proposal primary outcome: % deviation of the weight from the target
// weight. Positive = above target.
export function weightDeviationPct(weightKg: number | null, targetKg: number | null): number | null {
  if (weightKg == null || targetKg == null || targetKg === 0) return null
  return ((weightKg - targetKg) / targetKg) * 100
}

// IVC collapsibility index = (max - min) / max, used when the operator
// records both diameters but not the % directly.
export function ivcCollapsibilityPct(maxMm: number | null, minMm: number | null): number | null {
  if (maxMm == null || minMm == null || maxMm <= 0) return null
  return ((maxMm - minMm) / maxMm) * 100
}

export function urrPct(ureaPre: number | null, ureaPost: number | null): number | null {
  if (ureaPre == null || ureaPost == null || ureaPre <= 0) return null
  return ((ureaPre - ureaPost) / ureaPre) * 100
}

// Single-pool Kt/V, Daugirdas second-generation formula:
// spKt/V = -ln(R - 0.008*t) + (4 - 3.5R) * UF/W
// R = post/pre urea, t = session hours, UF = litres removed, W = post-HD kg.
export function spKtVDaugirdas(
  ureaPre: number | null,
  ureaPost: number | null,
  hours: number | null,
  ufLitres: number | null,
  postWeightKg: number | null
): number | null {
  if (ureaPre == null || ureaPost == null || hours == null || ufLitres == null || !postWeightKg || ureaPre <= 0) return null
  const r = ureaPost / ureaPre
  const inner = r - 0.008 * hours
  if (inner <= 0) return null
  return -Math.log(inner) + (4 - 3.5 * r) * (ufLitres / postWeightKg)
}

// Objective 6: agreement between the extravascular (LUS) and intravascular
// (IVC) markers. LUS congestion uses the same pre-specified cutoff as the
// dry-weight suggestion; IVC uses the operator's impression since no
// validated pediatric IVC/BSA reference cutoff exists.
export function lusIvcAgreement(lusTotal: number | null, ivc: IvcImpression | null): LusIvcAgreement | null {
  if (lusTotal == null || ivc == null) return null
  const lusCongested = lusTotal >= LUS_CONGESTION_THRESHOLD
  if (lusCongested && ivc === 'plethoric') return 'concordant_overload'
  if (lusCongested && ivc === 'collapsed') return 'lus_congestion_ivc_collapsed'
  if (lusCongested) return 'discordant_lus_only'
  if (ivc === 'plethoric') return 'discordant_ivc_only'
  return 'concordant_no_overload'
}

export const LUS_IVC_AGREEMENT_LABELS: Record<LusIvcAgreement, string> = {
  concordant_overload: 'Concordant — both show overload',
  concordant_no_overload: 'Concordant — no overload',
  discordant_lus_only: 'Discordant — LUS congestion, IVC normal',
  discordant_ivc_only: 'Discordant — IVC plethoric, LUS normal',
  lus_congestion_ivc_collapsed: 'Discordant — LUS congestion with collapsed IVC',
}

export interface BpIndexResult {
  sbpIndex: number | null
  dbpIndex: number | null
  category: string | null
  label: string | null
}

// Objective 4: BP expressed relative to the AAP 2017 stage-1 threshold
// (95th percentile for age/sex/height, capped at 130/80 -- the fixed
// adolescent cutoff for age >=13). Index >=1.0 = hypertensive range. Exact
// percentiles can't be derived from the 50/90/95 table, so the index +
// AAP category are stored as the analysable BP-percentile outcome.
export function bpIndex(
  sbp: number | null,
  dbp: number | null,
  ageYears: number | null,
  sex: Sex | null,
  heightPercentile: number | null
): BpIndexResult {
  const empty = { sbpIndex: null, dbpIndex: null, category: null, label: null }
  if (sbp == null || dbp == null || ageYears == null || sex == null || ageYears < 1) return empty
  const a = assessBloodPressure(sbp, dbp, ageYears, sex, heightPercentile)
  const sbpCut = ageYears >= 13 ? 130 : a.p95 ? Math.min(a.p95.sbp, 130) : null
  const dbpCut = ageYears >= 13 ? 80 : a.p95 ? Math.min(a.p95.dbp, 80) : null
  return {
    sbpIndex: sbpCut ? sbp / sbpCut : null,
    dbpIndex: dbpCut ? dbp / dbpCut : null,
    category: a.category === 'indeterminate' ? null : a.category,
    label: a.label,
  }
}

// Intervention fidelity: the dry weight that will apply from the next
// session after this session's decision.
export function newTargetWeight(
  targetKg: number | null,
  decision: LusGuidedDecision | null,
  adjustmentKg: number | null
): number | null {
  if (targetKg == null || decision == null) return null
  if (decision === 'no_change') return targetKg
  if (adjustmentKg == null) return null
  const step = Math.abs(adjustmentKg)
  return decision === 'decrease' ? targetKg - step : targetKg + step
}

// Protocol BP gate (pediatric adaptation of Kaysi's adult > 110/60 rule,
// set by the thesis supervisor 2026-12-14): reduce the dry weight only if
// end-of-session SBP and DBP are both at or above the 50th percentile for
// age and sex (AAP 2017 table, 50th height-percentile column) and there was
// no intradialytic hypotension. null = cannot be judged (missing BP, age or
// sex, or age < 1 y where the table has no row).
export function bpGatePassed(
  postSbp: number | null,
  postDbp: number | null,
  idh: boolean,
  ageYears: number | null,
  sex: Sex | null
): boolean | null {
  if (postSbp == null || postDbp == null || ageYears == null || sex == null) return null
  const p50 = bp50thPercentileForAgeSex(ageYears, sex)
  if (!p50) return null
  return postSbp >= p50.sbp && postDbp >= p50.dbp && !idh
}

export const STUDY_DAYS = [1, 15, 30, 45, 60] as const

// ---------------------------------------------------------------------------
// Confounder handling (interdialytic interval, infection, image quality)
// ---------------------------------------------------------------------------

// In a thrice-weekly schedule the short gaps are ~44 h and the long
// (weekend) gap ~68 h; B-lines are higher after the long gap. Anything at or
// above 60 h is analysed as a "long interval" session.
export const LONG_INTERVAL_HOURS = 60

export function isLongInterdialyticInterval(hours: number | null): boolean | null {
  if (hours == null || !Number.isFinite(hours)) return null
  return hours >= LONG_INTERVAL_HOURS
}

// Hours from the end of the previous session to the start of this one.
export function intervalHoursBetween(previousEndIso: string | null, thisStartIso: string | null): number | null {
  if (!previousEndIso || !thisStartIso) return null
  const a = Date.parse(previousEndIso)
  const b = Date.parse(thisStartIso)
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return null
  return (b - a) / 3_600_000
}

// Dry-weight step for the LUS-guided arm: 1% of the current target (dry)
// weight per step, set by the thesis supervisor 2026-12-14 in place of the
// adult protocol's flat 500 g (Kaysi et al., Kidney360 2026). Rounded to the
// nearest 50 g (the resolution of the unit scale), never below 50 g.
export const DW_STEP_PCT = 1

export function suggestedDryWeightStepKg(targetKg: number | null): number | null {
  if (targetKg == null || !(targetKg > 0)) return null
  const raw = (targetKg * DW_STEP_PCT) / 100
  const stepped = Math.round(raw * 20 + 1e-9) / 20
  return stepped > 0 ? stepped : 0.05
}

export type PrimaryExclusionReason = 'resp_infection' | 'fever' | 'inadequate_image' | 'unscheduled_time_point'

export const PRIMARY_EXCLUSION_LABELS: Record<PrimaryExclusionReason, string> = {
  resp_infection: 'Active respiratory infection',
  fever: 'Fever',
  inadequate_image: 'Inadequate LUS image quality',
  unscheduled_time_point: 'Not a protocol time point (day 1/15/30/45/60)',
}

// Sessions that stay in the dataset (intention-to-treat) but are left out of
// the per-protocol / sensitivity analysis of the LUS outcome.
export function primaryAnalysisExclusions(s: {
  currentRespInfection?: boolean | null
  fever?: boolean | null
  lusImageQuality?: string | null
  studyDay?: number | null
}): PrimaryExclusionReason[] {
  const out: PrimaryExclusionReason[] = []
  if (s.currentRespInfection) out.push('resp_infection')
  if (s.fever) out.push('fever')
  if (s.lusImageQuality === 'inadequate') out.push('inadequate_image')
  if (s.studyDay != null && !(STUDY_DAYS as readonly number[]).includes(s.studyDay)) out.push('unscheduled_time_point')
  return out
}

// ---------------------------------------------------------------------------
// Group comparison by protocol day (1/15/30/45/60) — the thesis outcome view.
// ---------------------------------------------------------------------------

export interface StudyDayTrendPoint {
  day: number
  g1Pre: number | null
  g1Post: number | null
  g1N: number
  g2Pre: number | null
  g2Post: number | null
  g2N: number
}

export function buildGroupTrendByStudyDay(
  sessions: { patientId: string; studyDay?: number | null; preLusTotal?: number | null; postLusTotal?: number | null }[],
  groupByPatientId: Map<string, LusStudyGroup>
): StudyDayTrendPoint[] {
  const avg = (v: number[]) => (v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null)
  return STUDY_DAYS.map((day) => {
    const pick = (g: LusStudyGroup) => sessions.filter((s) => s.studyDay === day && groupByPatientId.get(s.patientId) === g)
    const a = pick('group1_standard')
    const b = pick('group2_lus_guided')
    const num = (xs: (number | null | undefined)[]) => xs.filter((x): x is number => x != null)
    return {
      day,
      g1Pre: avg(num(a.map((s) => s.preLusTotal))),
      g1Post: avg(num(a.map((s) => s.postLusTotal))),
      g1N: num(a.map((s) => s.postLusTotal)).length,
      g2Pre: avg(num(b.map((s) => s.preLusTotal))),
      g2Post: avg(num(b.map((s) => s.postLusTotal))),
      g2N: num(b.map((s) => s.postLusTotal)).length,
    }
  })
}

// ---- Allocation after the baseline measurement (matched pairs, 1:1) ----
// Children are paired on baseline post-HD LUS (>= 6 vs < 6), age band and
// HD sessions per week; within each pair a sealed envelope decides who goes
// to Group 2, the other goes to Group 1. An odd child left over is
// allocated by simple randomization (its own envelope).

export interface AllocationCandidate {
  patientId: string
  baselinePostLus: number | null
  ageYears: number | null
  sessionsPerWeek: number | null
}

export type LusStratum = 'LUS≥6' | 'LUS<6'

export function lusStratum(postLus: number | null): LusStratum | null {
  if (postLus == null) return null
  return postLus >= LUS_CONGESTION_THRESHOLD ? 'LUS≥6' : 'LUS<6'
}

// Age bands used for matching: < 6, 6-11, >= 12 years.
export function ageBand(ageYears: number | null): 0 | 1 | 2 | null {
  if (ageYears == null) return null
  return ageYears < 6 ? 0 : ageYears < 12 ? 1 : 2
}

function pairDistance(a: AllocationCandidate, b: AllocationCandidate): number {
  let d = 0
  if (lusStratum(a.baselinePostLus) !== lusStratum(b.baselinePostLus)) d += 100
  const ba = ageBand(a.ageYears)
  const bb = ageBand(b.ageYears)
  d += ba == null || bb == null ? 15 : Math.abs(ba - bb) * 10
  const sa = a.sessionsPerWeek
  const sb = b.sessionsPerWeek
  d += sa == null || sb == null ? 5 : Math.min(Math.abs(sa - sb), 2) * 5
  if (a.ageYears != null && b.ageYears != null) d += Math.abs(a.ageYears - b.ageYears) * 0.1
  return d
}

// Greedy closest-pair matching among children who have a baseline LUS,
// within the same LUS stratum only.
// Returns the pairs (best match first) and the child(ren) left unpaired.
export function suggestMatchedPairs(candidates: AllocationCandidate[]): {
  pairs: [AllocationCandidate, AllocationCandidate][]
  unpaired: AllocationCandidate[]
} {
  const pool = candidates.filter((c) => c.baselinePostLus != null)
  const pairs: [AllocationCandidate, AllocationCandidate][] = []
  while (pool.length >= 2) {
    let best: [number, number] = [0, 1]
    let bestD = Infinity
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const d = pairDistance(pool[i], pool[j])
        if (d < bestD) {
          bestD = d
          best = [i, j]
        }
      }
    }
    // never pair across LUS strata: those children are left unpaired
    // (allocated by their own envelope or when a matching child arrives)
    if (bestD >= 100) break
    const [i, j] = best
    const b = pool.splice(j, 1)[0]
    const a = pool.splice(i, 1)[0]
    pairs.push([a, b])
  }
  return { pairs, unpaired: pool }
}

// Next free pair label (P1, P2, ...) given labels already used.
export function nextPairLabel(used: (string | null | undefined)[]): string {
  const nums = used.map((u) => /^P(\d+)$/.exec(u ?? '')?.[1]).filter(Boolean).map(Number)
  return `P${(nums.length ? Math.max(...nums) : 0) + 1}`
}
