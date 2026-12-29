import { describe, expect, it } from 'vitest'
import type { LabEntry } from '../types/domain'
import { buildLabTables, buildTrends, canonicalTest, flagFromRef, parseInlineSeries, parseTextBlocks, summarizeTrends, takeSection } from './clinicalReport'

let n = 0
function lab(date: string, test: string, value: number | null, extra: Partial<LabEntry> = {}): LabEntry {
  n += 1
  return { id: `l${n}`, patientId: 'p', date, test, value, ...extra }
}

describe('canonicalTest', () => {
  it('merges aliases and blood-gas prefixes', () => {
    expect(canonicalTest('Hb')).toBe('Hemoglobin')
    expect(canonicalTest('Hemoglobin')).toBe('Hemoglobin')
    expect(canonicalTest('Platelet')).toBe('Platelets')
    expect(canonicalTest('VBG - HCO3')).toBe('Bicarbonate')
    expect(canonicalTest('VBG - pH')).toBe('pH')
    expect(canonicalTest('Cr')).toBe('Creatinine')
    expect(canonicalTest('24h urine protein')).toBe('24h urine protein')
  })
})

describe('flagFromRef', () => {
  it('flags only against the row’s own range', () => {
    expect(flagFromRef(112, '136-145')).toBe('lo')
    expect(flagFromRef(150, '136–145')).toBe('hi')
    expect(flagFromRef(140, '136-145')).toBeNull()
    expect(flagFromRef(7, '<6')).toBe('hi')
    expect(flagFromRef(3, 'up to 6')).toBeNull()
    expect(flagFromRef(5, null)).toBeNull()
    expect(flagFromRef(5, 'see comment')).toBeNull()
  })
})

describe('buildLabTables', () => {
  it('pivots by category with dates as columns and chunks wide tables', () => {
    const rows = [
      lab('2026-12-27', 'Creatinine', 0.46, { category: 'Renal function' }),
      lab('2026-12-28', 'Cr', 0.5, { category: 'Renal function' }),
      lab('2026-12-27', 'Sodium', 112, { category: 'Electrolytes', ref: '136-145' }),
      lab('2026-12-28', 'UA', null, { category: 'Urinalysis', valueText: 'SG 1.002' }),
      lab('2026-12-28', 'UA', null, { category: 'Urinalysis', valueText: 'SG 1.004' }),
    ]
    const t = buildLabTables(rows)
    expect(t.map((x) => x.category)).toEqual(['Renal function', 'Electrolytes', 'Urinalysis'])
    expect(t[0].dates).toEqual(['2026-12-27', '2026-12-28'])
    expect(t[0].rows).toHaveLength(1)
    expect(t[0].rows[0].cells['2026-12-28'].text).toBe('0.5')
    expect(t[1].rows[0].cells['2026-12-27'].flag).toBe('lo')
    expect(t[2].rows[0].cells['2026-12-28'].text).toBe('SG 1.002 | SG 1.004')

    const many = Array.from({ length: 8 }, (_, i) => lab(`2026-12-${10 + i}`, 'BUN', i, { category: 'Renal function' }))
    const chunks = buildLabTables(many, 6)
    expect(chunks).toHaveLength(2)
    expect(chunks[0].dates).toHaveLength(6)
    expect(chunks[1].dates).toHaveLength(2)
  })
})

describe('buildTrends / summarizeTrends', () => {
  it('needs two days, one point per day, and reports first/last/peak/nadir', () => {
    const rows = [
      lab('2026-12-17', 'Creatinine', 3.2),
      lab('2026-12-19', 'Creatinine', 5.07),
      lab('2026-12-27', 'Cr', 1.07),
      lab('2026-12-27', 'Sodium', 140),
    ]
    const s = buildTrends(rows)
    expect(s.map((x) => x.label)).toEqual(['Cr'])
    const [sum] = summarizeTrends(s)
    expect(sum.first.value).toBe(3.2)
    expect(sum.last.value).toBe(1.07)
    expect(sum.peak).toEqual({ date: '2026-12-19', value: 5.07 })
    expect(sum.nadir.value).toBe(1.07)
    expect(sum.change).toBeCloseTo(-0.666, 2)
  })
})

describe('normalizeCount', () => {
  it('charts platelets and WBC saved in thousands as counts', () => {
    const s = buildTrends([lab('2026-12-17', 'Platelet', 90), lab('2026-12-23', 'Platelets', 341000)])
    expect(s[0].points.map((p) => p.value)).toEqual([90000, 341000])
    expect(s[0].unit).toBe('/µL')
  })
})

describe('parseTextBlocks', () => {
  it('finds headings, bullets, numbers and warnings', () => {
    const b = parseTextBlocks('شرح حال\n• پسر ۵ ماهه\n• **Na 112**\n\n1. Upper GI\n۲. VBG\n⚠️ اصلاح سریع Na\nیک جمله آزاد که عنوان نیست و بلند است و ادامه دارد تا بیش از هفتاد حرف بشود و عنوان حساب نشود.')
    expect(b[0]).toEqual({ kind: 'heading', text: 'شرح حال' })
    expect(b[1]).toEqual({ kind: 'bullet', text: 'پسر ۵ ماهه' })
    expect(b[2]).toEqual({ kind: 'bullet', text: 'Na 112' })
    expect(b[3]).toEqual({ kind: 'number', n: 1, text: 'Upper GI' })
    expect(b[4]).toEqual({ kind: 'number', n: 2, text: 'VBG' })
    expect(b[5]).toEqual({ kind: 'warn', text: 'اصلاح سریع Na' })
    expect(b[6].kind).toBe('para')
  })
  it('treats a bullet that starts with a warning sign as a warning', () => {
    expect(parseTextBlocks('• ⚠️ نبض ضعیف')).toEqual([{ kind: 'warn', text: 'نبض ضعیف' }])
  })
})

describe('parseInlineSeries', () => {
  it('reads arrow-separated series in typed order', () => {
    const s = parseInlineSeries('• Na: 112 ← 116 ← 129 ← 135 (۱۰/۰۸)\n• K: 3.0 ← 2.6 ← 2.8\n• Cr 3.08 → 1.49\n• T.bili / D.bili 2.61 / 1.00 ← 1.39 / 0.63\n• وزن 3200 g')
    expect(s).toEqual([
      { label: 'Na', values: [112, 116, 129, 135] },
      { label: 'K', values: [3, 2.6, 2.8] },
      { label: 'Cr', values: [3.08, 1.49] },
    ])
  })
})

describe('tables, key boxes and sections', () => {
  it('parses pipe tables and key lines', () => {
    const h = parseTextBlocks('روند وزن\n| a | b |\n| 1 | 2 |')
    expect(h[0]).toEqual({ kind: 'heading', text: 'روند وزن' })
    const b = parseTextBlocks('| زمان | Na |\n|---|---|\n| 12:31 | 112 |\n| 22:07 | 129 |\n✅ کلید افتراق: Cl ادرار')
    expect(b[0]).toEqual({ kind: 'table', head: ['زمان', 'Na'], rows: [['12:31', '112'], ['22:07', '129']] })
    expect(b[1]).toEqual({ kind: 'key', text: 'کلید افتراق: Cl ادرار' })
  })
  it('takes a lead block up to a blank line, or a tail block to the end', () => {
    const a = takeSection('جمع‌بندی در یک نگاه\nخط ۱\nخط ۲\n\nخلاصه\n• x', /^جمع‌بندی/, true)
    expect(a.section).toBe('خط ۱\nخط ۲')
    expect(a.rest).toBe('خلاصه\n• x')
    const t = takeSection('الکترولیت‌ها\n• Na\nتصویربرداری\n• سونو ۱\n• سونو ۲', /^تصویربرداری/, false)
    expect(t.section).toBe('• سونو ۱\n• سونو ۲')
    expect(t.rest).toBe('الکترولیت‌ها\n• Na')
    expect(takeSection('بدون عنوان', /^تصویربرداری/, false)).toEqual({ section: null, rest: 'بدون عنوان' })
  })
})
