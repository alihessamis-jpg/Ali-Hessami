import { describe, expect, it } from 'vitest'
import {
  EMPTY_LUS_ZONES,
  ageBand,
  lusStratum,
  nextPairLabel,
  suggestMatchedPairs,
  buildGroupTrendByStudyDay,
  bpGatePassed,
  intervalHoursBetween,
  isLongInterdialyticInterval,
  primaryAnalysisExclusions,
  suggestLusGuidedDecision,
  suggestedDryWeightStepKg,
  sumLusZones,
} from './lusStudy'

const base = {
  postLusTotal: 8,
  postIvcMaxBsa: 9,
  intradialyticHypotension: false,
  intradialyticMuscleCramp: false,
  investigatorVolumeAssessment: null,
}

describe('suggestLusGuidedDecision', () => {
  it('suggests a decrease for residual congestion with a non-small IVC', () => {
    expect(suggestLusGuidedDecision(base).decision).toBe('decrease')
  })
  it('routes to review when there is a respiratory infection or fever', () => {
    expect(suggestLusGuidedDecision({ ...base, respiratoryInfectionOrFever: true }).decision).toBe('review')
  })
  it('holds the dry weight when the BP gate is not passed', () => {
    expect(suggestLusGuidedDecision({ ...base, bpGatePassed: false }).decision).toBe('no_change')
  })
  it('still decreases when the BP gate is unknown', () => {
    expect(suggestLusGuidedDecision({ ...base, bpGatePassed: null }).decision).toBe('decrease')
  })
  it('safety brake wins over congestion', () => {
    expect(suggestLusGuidedDecision({ ...base, intradialyticHypotension: true }).decision).toBe('review')
  })
  it('reduces only on days 1 and 15; days 30-60 are observation', () => {
    expect(suggestLusGuidedDecision({ ...base, studyDay: 1 }).decision).toBe('decrease')
    expect(suggestLusGuidedDecision({ ...base, studyDay: 15 }).decision).toBe('decrease')
    expect(suggestLusGuidedDecision({ ...base, studyDay: 30 }).decision).toBe('no_change')
    expect(suggestLusGuidedDecision({ ...base, studyDay: 60 }).decision).toBe('no_change')
  })
  it('low LUS + small IVC: no change without symptoms, increase with signs of hypovolemia', () => {
    const low = { ...base, postLusTotal: 3, postIvcMaxBsa: 4 }
    expect(suggestLusGuidedDecision(low).decision).toBe('no_change')
    expect(suggestLusGuidedDecision({ ...low, intradialyticHypotension: true }).decision).toBe('increase')
    expect(suggestLusGuidedDecision({ ...low, intradialyticMuscleCramp: true, studyDay: 45 }).decision).toBe('increase')
    expect(suggestLusGuidedDecision({ ...low, investigatorVolumeAssessment: 'possible_hypovolemia' }).decision).toBe('increase')
  })
  it('discordant (high LUS, small IVC) holds', () => {
    expect(suggestLusGuidedDecision({ ...base, postIvcMaxBsa: 4 }).decision).toBe('no_change')
  })
})

describe('suggestedDryWeightStepKg', () => {
  it('is 1% of target, rounded to the nearest 50 g', () => {
    expect(suggestedDryWeightStepKg(15)).toBeCloseTo(0.15)
    expect(suggestedDryWeightStepKg(30)).toBeCloseTo(0.3)
    expect(suggestedDryWeightStepKg(36.3)).toBeCloseTo(0.35)
    expect(suggestedDryWeightStepKg(50)).toBeCloseTo(0.5)
  })
  it('never returns less than 50 g for a valid weight', () => {
    expect(suggestedDryWeightStepKg(2)).toBeCloseTo(0.05)
  })
  it('returns null without a target', () => {
    expect(suggestedDryWeightStepKg(null)).toBeNull()
  })
})

describe('bpGatePassed (>= 50th percentile for age/sex, AAP 2017)', () => {
  // 50th percentile, 50th height column: boy 5 y = 94/53; girl 10 y = 99/60; boy 17 y = 117/68
  it('passes at or above the 50th percentile with no IDH', () => {
    expect(bpGatePassed(94, 53, false, 5, 'M')).toBe(true)
    expect(bpGatePassed(105, 65, false, 10, 'F')).toBe(true)
  })
  it('fails when SBP or DBP is below the 50th percentile', () => {
    expect(bpGatePassed(93, 60, false, 5, 'M')).toBe(false)
    expect(bpGatePassed(110, 59, false, 10, 'F')).toBe(false)
  })
  it('fails with intradialytic hypotension', () => {
    expect(bpGatePassed(120, 70, true, 10, 'F')).toBe(false)
  })
  it('uses the 17-year row for older patients and is unknown below 1 year', () => {
    expect(bpGatePassed(117, 68, false, 17.8, 'M')).toBe(true)
    expect(bpGatePassed(100, 60, false, 0.5, 'M')).toBeNull()
    expect(bpGatePassed(100, 60, false, null, 'M')).toBeNull()
  })
  it('a young child no longer needs the adult 110/60', () => {
    expect(bpGatePassed(100, 58, false, 6, 'F')).toBe(true)
  })
})

describe('interdialytic interval', () => {
  it('flags the weekend-type long gap', () => {
    expect(isLongInterdialyticInterval(68)).toBe(true)
    expect(isLongInterdialyticInterval(44)).toBe(false)
    expect(isLongInterdialyticInterval(null)).toBeNull()
  })
  it('computes hours between two timestamps', () => {
    expect(intervalHoursBetween('2026-12-01T12:00', '2026-12-03T08:00')).toBe(44)
    expect(intervalHoursBetween('2026-12-03T08:00', '2026-12-01T12:00')).toBeNull()
  })
})

describe('primaryAnalysisExclusions', () => {
  it('lists every reason that applies', () => {
    expect(
      primaryAnalysisExclusions({ currentRespInfection: true, fever: true, lusImageQuality: 'inadequate', studyDay: 0 })
    ).toEqual(['resp_infection', 'fever', 'inadequate_image', 'unscheduled_time_point'])
  })
  it('is empty for a clean protocol session', () => {
    expect(primaryAnalysisExclusions({ lusImageQuality: 'adequate', studyDay: 15 })).toEqual([])
  })
})

describe('sumLusZones', () => {
  it('needs all 12 zones', () => {
    expect(sumLusZones(EMPTY_LUS_ZONES)).toBeNull()
    const all1 = Object.fromEntries(Object.keys(EMPTY_LUS_ZONES).map((k) => [k, 1])) as unknown as typeof EMPTY_LUS_ZONES
    expect(sumLusZones(all1)).toBe(12)
  })
})

describe('buildGroupTrendByStudyDay', () => {
  it('averages pre and post LUS per group at each protocol day', () => {
    const groups = new Map([
      ['a', 'group1_standard' as const],
      ['b', 'group2_lus_guided' as const],
      ['c', 'group2_lus_guided' as const],
    ])
    const pts = buildGroupTrendByStudyDay(
      [
        { patientId: 'a', studyDay: 1, preLusTotal: 10, postLusTotal: 6 },
        { patientId: 'b', studyDay: 1, preLusTotal: 8, postLusTotal: 5 },
        { patientId: 'c', studyDay: 1, preLusTotal: 9, postLusTotal: null },
        { patientId: 'b', studyDay: 60, preLusTotal: 4, postLusTotal: 2 },
        { patientId: 'x', studyDay: 1, preLusTotal: 30, postLusTotal: 30 },
      ],
      groups
    )
    expect(pts.map((p) => p.day)).toEqual([1, 15, 30, 45, 60])
    expect(pts[0]).toEqual({ day: 1, g1Pre: 10, g1Post: 6, g1N: 1, g2Pre: 8.5, g2Post: 5, g2N: 1 })
    expect(pts[4].g2Post).toBe(2)
    expect(pts[1].g1Post).toBeNull()
  })
})

describe('matched-pair allocation helpers', () => {
  const c = (id: string, lus: number | null, age: number | null, spw: number | null) => ({
    patientId: id,
    baselinePostLus: lus,
    ageYears: age,
    sessionsPerWeek: spw,
  })
  it('stratifies at LUS 6 and bands age at 6 and 12', () => {
    expect(lusStratum(6)).toBe('LUS≥6')
    expect(lusStratum(5)).toBe('LUS<6')
    expect(lusStratum(null)).toBeNull()
    expect(ageBand(5.9)).toBe(0)
    expect(ageBand(6)).toBe(1)
    expect(ageBand(12)).toBe(2)
  })
  it('pairs within the same LUS stratum and age band first', () => {
    const r = suggestMatchedPairs([c('a', 8, 10, 3), c('b', 2, 10, 3), c('c', 9, 11, 3), c('d', 3, 9, 3)])
    const ids = r.pairs.map((p) => p.map((x) => x.patientId).sort().join('')).sort()
    expect(ids).toEqual(['ac', 'bd'])
    expect(r.unpaired).toHaveLength(0)
  })
  it('leaves the odd child unpaired and skips children without a baseline', () => {
    const r = suggestMatchedPairs([c('a', 8, 10, 3), c('b', 7, 10, 3), c('c', 2, 4, 2), c('d', null, 9, 3)])
    expect(r.pairs).toHaveLength(1)
    expect(r.unpaired.map((x) => x.patientId)).toEqual(['c'])
  })
  it('never pairs children from different LUS strata', () => {
    const r = suggestMatchedPairs([c('a', 2, 17, 3), c('b', 2, 17, 3), c('c', 4, 17, 3), c('d', 10, 8, 3)])
    expect(r.pairs).toHaveLength(1)
    expect(r.unpaired.map((x) => x.patientId).sort()).toEqual(['c', 'd'])
  })
  it('numbers pairs P1, P2, …', () => {
    expect(nextPairLabel([])).toBe('P1')
    expect(nextPairLabel(['P1', null, 'P3', 'x'])).toBe('P4')
  })
})
