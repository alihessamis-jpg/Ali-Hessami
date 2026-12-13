import { describe, expect, it } from 'vitest'
import { Registry } from '../tools.ts'
import { deepScrub, defaultsFromChart, defaultsLine, isCreatinineTest, KB_TOOL_DEFS, prefill, registerKbOutput } from '../pedsKb.ts'

const chart = {
  patient: { age: 7, sex: 'دختر', dob: '2018-12-11', weight: 20, height: 115 },
  growth: [
    { date: '2026-06-01', weight_kg: 21, height_cm: 118 },
    { date: '2026-12-01', weight_kg: 22, height_cm: 120 },
  ],
  labs: [
    { date: '2026-12-01', test: 'Cr', value: 0.5 },
    { date: '2026-11-01', test: 'Creatinine', value: 0.9 },
    { date: '2026-12-02', test: 'Urine Cr', value: 40 },
    { date: '2026-12-02', test: 'Na', value: 131 },
  ],
  meds: [
    { name: 'Prednisolone', dose: '36 mg', route: 'PO', freq: 'daily', active: true },
    { name: 'Old drug', active: false },
  ],
}

describe('assistant × peds-KB', () => {
  it('chart → calculator inputs (latest growth row, latest serum creatinine, eGFR)', () => {
    const d = defaultsFromChart(chart, new Date('2026-12-11'))
    expect(d).toMatchObject({ age_years: 8, sex: 'F', weight_kg: 22, height_cm: 120, scr_mg_dl: 0.5, egfr: 84 })
    expect(d.medications).toEqual(['Prednisolone 36 mg PO daily'])
    const line = defaultsLine(d)
    expect(line).toContain('weight 22 kg')
    expect(line).not.toMatch(/2018/) // DOB never leaves the server
  })

  it('creatinine test names', () => {
    expect(isCreatinineTest('Cr')).toBe(true)
    expect(isCreatinineTest('SCr')).toBe(true)
    expect(isCreatinineTest('creatinine')).toBe(true)
    expect(isCreatinineTest('Urine Cr')).toBe(false)
    expect(isCreatinineTest('Cr clearance')).toBe(false)
    expect(isCreatinineTest('CRP')).toBe(false)
  })

  it('prefill only fills what the model left out', () => {
    const d = { age_years: 8, sex: 'F' as const, weight_kg: 22, height_cm: 120, scr_mg_dl: 0.5, egfr: 84 }
    expect(prefill('egfr_calculate', {}, d)).toEqual({ age_years: 8, sex: 'F', height_cm: 120, scr_mg_dl: 0.5 })
    expect(prefill('dose_calculate', { weight_kg: 18, dose_per_kg: 2 }, d)).toMatchObject({ weight_kg: 18, egfr: 84 })
    expect(prefill('growth_assess', { age_days: 300 }, d)).not.toHaveProperty('age_years')
    expect(prefill('kb_search', { query: 'x' }, d)).toEqual({ query: 'x' })
  })

  it('tool schemas are cleaned for Gemini', () => {
    expect(KB_TOOL_DEFS).toHaveLength(12)
    expect(JSON.stringify(KB_TOOL_DEFS)).not.toMatch(/additionalProperties|"default"/)
  })

  it('kb_search results get citation ids', () => {
    const reg = new Registry({})
    const out = registerKbOutput('kb_search', { rules: 'r', results: [{ source: 'Protocol X', kind: 'center_protocol', heading: 'Dose', pages: '4', text: 'abc' }] }, reg) as {
      results: { id: string }[]
    }
    expect(out.results[0].id).toBe('S1')
    expect(reg.map.get('S1')?.label).toContain('پروتکل مرکز')
  })

  it('scrubs strings without breaking numbers', () => {
    const out = deepScrub({ z: 3, note: 'bed 3 Ali' }, (t) => t.replace(/\bAli\b/, '[x]'))
    expect(out).toEqual({ z: 3, note: 'bed 3 [x]' })
  })
})
