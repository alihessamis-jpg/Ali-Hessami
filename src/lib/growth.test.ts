import { describe, expect, it } from 'vitest'
import {
  buildReferenceCurve,
  headCircumferenceForAgePercentile,
  heightForAgePercentile,
  weightForAgePercentile,
} from './growth'

// Expected values are the published reference medians/percentile lines
// (CDC 2000 and WHO 2006); the 20-year values were also checked by eye
// against the clinic's printed CDC 2000 paper charts.

function valuesAt(measurement: 'weight' | 'height' | 'headCirc', sex: 'M' | 'F', ageMonths: number) {
  const curve = buildReferenceCurve(measurement, sex, 'cdc')
  return curve.find((p) => p.ageMonths >= ageMonths)!.values
}

describe('growth references', () => {
  it('CDC 2000 infant: a 12-month boy of 10.3 kg sits on the 50th percentile', () => {
    expect(weightForAgePercentile(10.3, 12, 'M', 'cdc')).toBeCloseTo(50, -1)
  })

  it('WHO (default) and CDC differ under 2 years', () => {
    // 7.9 kg at 12 months: ~3.5th on WHO, under the 1st on CDC 2000.
    expect(weightForAgePercentile(7.9, 12, 'M')).toBeGreaterThan(3)
    expect(weightForAgePercentile(7.9, 12, 'M', 'cdc')).toBeLessThan(1)
  })

  it('from 2 years both references are CDC 2000 2-20 y', () => {
    expect(heightForAgePercentile(138.6, 120, 'F', 'cdc')).toBeCloseTo(heightForAgePercentile(138.6, 120, 'F'), 6)
  })

  it('CDC 2-20 y lines at 20 years match the paper charts', () => {
    const girlH = valuesAt('height', 'F', 239.5)
    expect(girlH[3]).toBeCloseTo(151.1, 0)
    expect(girlH[50]).toBeCloseTo(163.3, 0)
    expect(girlH[97]).toBeCloseTo(175.5, 0)
    const boyW = valuesAt('weight', 'M', 239.5)
    expect(boyW[50]).toBeCloseTo(70.6, 0)
    expect(boyW[97]).toBeCloseTo(100.7, 0)
  })

  it('CDC chart mode draws the paper charts’ 7 percentile lines', () => {
    expect(Object.keys(valuesAt('weight', 'M', 12)).map(Number)).toEqual([3, 10, 25, 50, 75, 90, 97])
    expect(Object.keys(buildReferenceCurve('weight', 'M')[0].values).map(Number)).toEqual([3, 15, 50, 85, 97])
  })

  it('CDC head circumference runs to 36 months', () => {
    const hc = valuesAt('headCirc', 'M', 36)
    expect(hc[3]).toBeCloseTo(46.4, 0)
    expect(hc[97]).toBeCloseTo(52.6, 0)
    expect(headCircumferenceForAgePercentile(45, 40, 'M', 'cdc')).toBeNull()
  })
})
