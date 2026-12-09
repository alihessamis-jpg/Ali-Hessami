import { describe, expect, it } from 'vitest'
import { creatinineSeries, sparklineCoords } from './crTrend'
import type { LabEntry } from '../types/domain'

const cr = (patientId: string, date: string, value: number | null, unit: string | null = 'mg/dL', test = 'Creatinine'): LabEntry => ({
  id: `${patientId}-${date}-${test}`,
  patientId,
  date,
  test,
  value,
  unit,
})

describe('creatinineSeries', () => {
  it('keeps the last N numeric results per patient, oldest first, with the direction of the last change', () => {
    const s = creatinineSeries(
      [
        cr('a', '2026-12-03', 0.5),
        cr('a', '2026-12-01', 0.4),
        cr('a', '2026-12-05', 0.9),
        cr('a', '2026-12-04', null),
        cr('a', '2026-12-06', 0.7),
        cr('b', '2026-12-06', 1.1),
        cr('a', '2026-12-07', 9, 'mg/dL', 'Potassium'),
      ],
      3,
    )
    expect(s.get('a')?.points.map((p) => p.value)).toEqual([0.5, 0.9, 0.7])
    expect(s.get('a')?.trend).toBe('down')
    expect(s.get('b')?.points).toHaveLength(1)
    expect(s.get('b')?.trend).toBeNull()
  })

  it('draws only results in the latest unit', () => {
    const s = creatinineSeries([cr('a', '2026-12-01', 70, 'µmol/L'), cr('a', '2026-12-02', 0.8, 'mg/dl'), cr('a', '2026-12-03', 1.0, 'mg/dL')])
    expect(s.get('a')?.points.map((p) => p.value)).toEqual([0.8, 1.0])
    expect(s.get('a')?.trend).toBe('up')
  })
})

describe('sparklineCoords', () => {
  it('maps the highest value to the top and the lowest to the bottom', () => {
    expect(sparklineCoords([1, 3, 2], 44, 24, 2)).toEqual([
      [2, 22],
      [22, 2],
      [42, 12],
    ])
  })
  it('draws a flat series in the middle and a single point centred', () => {
    expect(sparklineCoords([1, 1], 40, 20)).toEqual([
      [2, 10],
      [38, 10],
    ])
    expect(sparklineCoords([1], 40, 20)).toEqual([[20, 10]])
  })
})
