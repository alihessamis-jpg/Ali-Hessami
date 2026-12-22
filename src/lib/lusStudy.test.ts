import { describe, expect, it } from 'vitest'
import {
  EMPTY_LUS_ZONES,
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
