import { describe, expect, it } from 'vitest'
import { C, csvToRecords, egfrFor, groupByAuthority, latestPanel, lmsAt, pagesToNote, parseCsv, roundingWarning, zFor, type KbHit } from './pedsKb'

describe('pedsKb (browser helpers)', () => {
  it('growth: girl 8 y, 120 cm → height z −1.13 (WHO 2007)', () => {
    const rows = [
      { age_years: 7.9167, l: 1, m: 125.9, s: 0.0458 },
      { age_years: 8, l: 1.0, m: 126.5558, s: 0.04581 },
      { age_years: 8.0833, l: 1, m: 127.1, s: 0.0458 },
    ]
    const p = lmsAt(rows, 'WHO2007', 'height', 8)!
    expect(p.M).toBe(126.5558)
    expect(zFor('height', 120, p, 8)).toMatchObject({ z: -1.13, percentile: 12.9, classification: 'Normal' })
  })

  it('growth: WHO 2006 never interpolates across the 2-year length/height seam', () => {
    const rows = [
      { age_years: 1.99, l: 1, m: 86, s: 0.04 },
      { age_years: 1.998631, l: 1, m: 86.1, s: 0.04 }, // last recumbent-length row
      { age_years: 2.0, l: 1, m: 87.1, s: 0.04 }, // standing height table starts at 2 y
      { age_years: 2.01, l: 1, m: 87.2, s: 0.04 },
    ]
    const m = lmsAt(rows, 'WHO2006', 'height', 1.995)!.M
    expect(m).toBeGreaterThan(86)
    expect(m).toBeLessThan(86.1)
    expect(lmsAt(rows, 'WHO2006', 'height', 2)!.M).toBeCloseTo(87.114, 3) // standing table only
  })

  it('eGFR under a creatinine', () => {
    expect(egfrFor(8, 'F', 120, 0.5)).toEqual({ ckid: 84, bedside: 99, stage: 'G2' })
    expect(egfrFor(8, 'F', null, 0.5)).toBeNull()
  })

  it('prednisolone 2 mg/kg/day × 18 kg (max 60) → 12 mL of 15 mg/5 mL, no warning', () => {
    const d = C.doseCalc({ weight_kg: 18, dose_per_kg: 2, basis: 'per_day', frequency_per_day: 1, max_daily: 60 })
    const x = C.productAmount(d.per_dose, d.unit, { generic_name: 'Prednisolone', dosage_form: 'SOLUTION', strength_value: 15, strength_unit: 'mg', per_volume_ml: 5 })
    expect(x).toMatchObject({ give_ml: 12, delivers: 36, deviation_percent: 0 })
    expect(roundingWarning(x)).toBeNull()
    expect(`${C.faDigits(12)} سی‌سی ${C.faFrequency(1)}`).toBe('۱۲ سی‌سی روزی یک بار')
  })

  it('rounding warning above 10 % is shown for liquids too', () => {
    expect(roundingWarning({ product: 'x', give_ml: 0.1, deviation_percent: 25 })).toMatch(/25/)
  })

  it('acid–base: Na 131 / Cl 104 / HCO3 14 → normal-AG metabolic acidosis', () => {
    const o = C.renalCalcs({ na: 131, cl: 104, hco3: 14 }) as { anion_gap: { anion_gap: number; interpretation: string } }
    expect(o.anion_gap.anion_gap).toBe(13)
    expect(o.anion_gap.interpretation).toMatch(/^Normal anion gap/)
  })

  it('groups search hits by authority', () => {
    const h = (kind: KbHit['kind'], t: string) => ({ chunkId: t, bookTitle: t, kind, authority: 0, organization: null, chapterTitle: null, heading: null, pageFrom: null, pageTo: null, snippet: '', content: '' })
    const g = groupByAuthority([h('book', 'a'), h('center_protocol', 'b'), h('guideline', 'c'), h('book', 'd')])
    expect(g.map((x) => x.kind)).toEqual(['center_protocol', 'guideline', 'book'])
    expect(g[2].hits.map((x) => x.chunkId)).toEqual(['a', 'd'])
  })

  it('latest lab panel (serum only, latest date)', () => {
    const p = latestPanel([
      { date: '2026-12-01', test: 'Sodium', value: 140 },
      { date: '2026-12-05', test: 'Sodium', value: 131 },
      { date: '2026-12-05', test: 'Chloride', value: 104 },
      { date: '2026-12-05', test: 'Bicarbonate', value: 14 },
      { date: '2026-12-05', test: 'Urine Sodium', value: 40 },
    ])
    expect(p.date).toBe('2026-12-05')
    expect(p.results).toEqual([
      { analyte: 'sodium', value: 131 },
      { analyte: 'chloride', value: 104 },
      { analyte: 'bicarbonate', value: 14 },
    ])
  })

  it('CSV import', () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"']])
    const { records, errors } = csvToRecords('analyte,low,high,aliases,foo\nsodium,135,145,na;Na+,1\n', { analyte: 'text', low: 'number', high: 'number', aliases: 'list' })
    expect(records).toEqual([{ analyte: 'sodium', low: 135, high: 145, aliases: ['na', 'Na+'] }])
    expect(errors[0]).toMatch(/foo/)
  })

  it('protocol PDF pages → note with page markers', () => {
    expect(pagesToNote(['first', '', 'third'], 1)).toBe('## صفحه 1 {#p1}\n\n{p.1}\n\nfirst\n\n## صفحه 3 {#p3}\n\n{p.3}\n\nthird')
  })
})
