// Pediatric KB: the owner's three acceptance cases, plus the shared handlers
// run against a small in-memory stand-in for the Supabase client.
import { describe, expect, it } from 'vitest'
import * as C from '../calc.ts'
import { KB_TOOLS, runKbTool } from '../tools.ts'

type Row = Record<string, unknown>

/** Minimal supabase-js look-alike: enough of the query builder for the handlers. */
function fakeDb(tables: Record<string, Row[]>, rpc: Record<string, (args: Row) => Row[]> = {}) {
  return {
    rpc: async (fn: string, args: Row) => ({ data: rpc[fn] ? rpc[fn](args) : [], error: null }),
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] === v)), b),
        neq: (c: string, v: unknown) => ((rows = rows.filter((r) => r[c] !== v)), b),
        ilike: (c: string, p: string) => {
          const re = new RegExp('^' + p.replace(/%/g, '.*') + '$', 'i')
          rows = rows.filter((r) => re.test(String(r[c] ?? '')))
          return b
        },
        lt: (c: string, v: number) => ((rows = rows.filter((r) => Number(r[c]) < v)), b),
        lte: (c: string, v: number) => ((rows = rows.filter((r) => Number(r[c]) <= v)), b),
        gte: (c: string, v: number) => ((rows = rows.filter((r) => Number(r[c]) >= v)), b),
        order: (c: string, o?: { ascending?: boolean }) => {
          rows.sort((x, y) => (String(x[c]) < String(y[c]) ? -1 : String(x[c]) > String(y[c]) ? 1 : 0) * (o?.ascending === false ? -1 : 1))
          return b
        },
        limit: (n: number) => ((rows = rows.slice(0, n)), b),
        or: () => b,
        then: (res: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve(res({ data: rows, error: null })),
      }
      return b
    },
  }
}

const OWNER = '00000000-0000-0000-0000-000000000001'
const pred = (o: Row): Row => ({ owner_id: OWNER, generic_name: 'Prednisolone', availability: 'listed', route: 'ORAL', strength_unit: 'mg', ...o })
const formulary = [
  pred({ dosage_form: 'SOLUTION', strength_value: 15, per_volume_ml: 5 }),
  pred({ dosage_form: 'TABLET', strength_value: 5, scored: true }),
  pred({ dosage_form: 'SUSPENSION', strength_value: 15, per_volume_ml: null }), // volume not filled yet
]
// WHO 2007 girls, 8.0 y (kb_growth_lms rows)
const lmsRows: Row[] = [
  { reference: 'WHO2007', measurement: 'height', sex: 'F', age_years: 8, l: 1.0, m: 126.5558, s: 0.04581 },
  { reference: 'WHO2007', measurement: 'weight', sex: 'F', age_years: 8, l: -0.5627, m: 25.0262, s: 0.16186 },
  { reference: 'WHO2007', measurement: 'bmi', sex: 'F', age_years: 8, l: -1.388, m: 15.681, s: 0.11291 },
]
const ctx = { sb: fakeDb({ kb_formulary: formulary, kb_growth_lms: lmsRows }), owner: OWNER }

describe('peds-kb acceptance cases', () => {
  it('prednisolone 2 mg/kg/day, 18 kg, max 60 → 36 mg = 12 mL of 15 mg/5 mL', async () => {
    const d = C.doseCalc({ weight_kg: 18, dose_per_kg: 2, basis: 'per_day', frequency_per_day: 1, max_daily: 60 })
    expect(d.per_dose).toBe(36)
    expect(d.caps_applied).toEqual([])
    const x = C.productAmount(36, 'mg', formulary[0] as unknown as C.Product) as { give_ml: number; deviation_percent: number }
    expect(x.give_ml).toBe(12)
    expect(x.deviation_percent).toBe(0)

    const rx = (await runKbTool('prescription_draft', { weight_kg: 18, items: [{ drug: 'prednisolone', dose_per_kg: 2, basis: 'per_day', frequency_per_day: 1, max_daily: 60, preferred_form: 'syrup' }] }, ctx)) as {
      lines: { en: string; fa: string; warnings: string[] }[]
      footer_fa: string
    }
    expect(rx.lines[0].fa).toBe('۱۲ سی‌سی روزی یک بار')
    expect(rx.lines[0].en).toContain('12 mL (36 mg)')
    expect(rx.footer_fa).toBe('پیش‌نویس — نیازمند بازبینی و امضای پزشک')
  })

  it('never doses a liquid with no per_volume_ml', () => {
    const x = C.productAmount(36, 'mg', formulary[2] as unknown as C.Product) as { skipped?: string; give_ml?: number }
    expect(x.give_ml).toBeUndefined()
    expect(x.skipped).toMatch(/volume/)
  })

  it('girl 8 y, 22 kg, 120 cm → height z ≈ −1.13', async () => {
    const g = (await runKbTool('growth_assess', { sex: 'F', age_years: 8, weight_kg: 22, height_cm: 120 }, ctx)) as {
      results: Record<string, { z: number; percentile: number }>
    }
    expect(g.results.height.z).toBe(-1.13)
    expect(g.results.height.percentile).toBe(12.9)
    expect(g.results.weight.z).toBe(-0.83)
    expect(g.results.bmi.z).toBe(-0.23)
  })

  it('Na 131 / Cl 104 / HCO3 14 → normal-AG metabolic acidosis', () => {
    const o = C.renalCalcs({ na: 131, cl: 104, hco3: 14 }) as { anion_gap: { anion_gap: number; interpretation: string }; winters_expected_paco2: { value: string } }
    expect(o.anion_gap.anion_gap).toBe(13)
    expect(o.anion_gap.interpretation).toMatch(/^Normal anion gap \(hyperchloremic\) metabolic acidosis/)
    expect(o.winters_expected_paco2.value).toBe('27–31 mmHg')
  })
})

describe('peds-kb calculators', () => {
  it('eGFR: bedside Schwartz and CKiD U25 with KDIGO stage', () => {
    const e = C.egfr({ age_years: 8, sex: 'F', height_cm: 120, scr_mg_dl: 0.5 }) as Record<string, { egfr: number }> & { kdigo_gfr_category: string }
    expect(e.bedside_schwartz.egfr).toBe(99) // 0.413 × 120 / 0.5
    expect(e.ckid_u25_creatinine.egfr).toBe(84) // 36.1 × 1.008^-4 = 34.97; × 1.2 / 0.5 = 83.9
    expect(e.kdigo_gfr_category).toMatch(/^G2/)
  })
  it('Holliday–Segar 22 kg → 1540 mL/day, 62 mL/h', () => {
    const f = C.fluids({ weight_kg: 22 }) as { maintenance: { ml_per_day: number; ml_per_hour: number } }
    expect(f.maintenance.ml_per_day).toBe(1540)
    expect(f.maintenance.ml_per_hour).toBe(62)
  })
  it('BSA Mosteller', () => {
    expect(C.bsaBmi(22, 120).bsa_m2).toBe(0.86)
  })
  it('exposes the same 12 MCP tool names', () => {
    expect(KB_TOOLS.map((t) => t.name)).toEqual([
      'kb_search', 'drug_lookup', 'dose_calculate', 'prescription_draft', 'egfr_calculate', 'body_size',
      'fluid_calculate', 'renal_electrolyte_calculate', 'growth_assess', 'development_check', 'lab_interpret', 'order_set',
    ])
  })
})
