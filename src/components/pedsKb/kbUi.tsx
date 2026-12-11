// Small shared pieces for «پایگاه دانش اطفال»: numeric field grids and a
// readable view of a calculator's JSON result (formulas shown under values).
import type { ReactNode } from 'react'
import type { FieldDef, Values } from '../../lib/pedsKbForm'

export function Fields({ defs, values, onChange, idPrefix = 'kbf' }: { defs: FieldDef[]; values: Values; onChange: (v: Values) => void; idPrefix?: string }) {
  return (
    <div className="kb-fields">
      {defs.map((d) => {
        const set = (x: string) => onChange({ ...values, [d.key]: x })
        const id = `${idPrefix}-${d.key}`
        return (
          <label key={d.key} className="kb-field" htmlFor={id}>
            {d.label}
            {d.kind === 'sex' ? (
              <select id={id} value={values[d.key] ?? ''} onChange={(e) => set(e.target.value)}>
                <option value="">—</option>
                <option value="M">پسر (M)</option>
                <option value="F">دختر (F)</option>
              </select>
            ) : d.kind === 'select' ? (
              <select id={id} value={values[d.key] ?? ''} onChange={(e) => set(e.target.value)}>
                {d.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : d.kind === 'bool' ? (
              <select id={id} value={values[d.key] ?? ''} onChange={(e) => set(e.target.value)}>
                <option value="">—</option>
                <option value="true">بله</option>
                <option value="false">خیر</option>
              </select>
            ) : (
              <input
                id={id}
                dir="ltr"
                inputMode={d.kind === 'text' ? 'text' : 'decimal'}
                type="text"
                placeholder={d.placeholder}
                value={values[d.key] ?? ''}
                onChange={(e) => set(e.target.value)}
              />
            )}
          </label>
        )
      })}
    </div>
  )
}

const FORMULA_KEYS = new Set(['formula', 'method', 'read', 'note', 'description', 'valid_age', 'warning', 'interpretation', 'classification'])
const LABEL: Record<string, string> = {
  bedside_schwartz: 'Bedside Schwartz',
  ckid_u25_creatinine: 'CKiD U25 (creatinine)',
  ckid_u25_cystatin: 'CKiD U25 (cystatin C)',
  ckid_u25_combined: 'CKiD U25 (combined)',
  kdigo_gfr_category: 'KDIGO G',
  bsa_m2: 'BSA (m²)',
  bmi_kg_m2: 'BMI (kg/m²)',
  ml_per_day: 'mL/day',
  ml_per_hour: 'mL/h',
  deficit_ml: 'Deficit (mL)',
  first_8h_ml_per_hour: 'First 8 h (mL/h)',
  next_16h_ml_per_hour: 'Next 16 h (mL/h)',
  bolus_ml: 'Bolus (mL)',
  anion_gap: 'Anion gap',
  albumin_corrected_ag: 'Albumin-corrected AG',
  delta_ratio: 'Delta ratio',
  winters_expected_paco2: "Winter's expected PaCO2",
  corrected_calcium_mg_dl: 'Corrected Ca (mg/dL)',
  glucose_corrected_na: 'Glucose-corrected Na',
  serum_osmolality: 'Serum osmolality',
  osmolal_gap: 'Osmolal gap',
  fena_percent: 'FENa %',
  feurea_percent: 'FEUrea %',
  urine_anion_gap: 'Urine anion gap',
  ttkg: 'TTKG',
  phosphate_handling: 'Phosphate',
  trp_percent: 'TRP %',
  tmp_gfr_mg_dl: 'TmP/GFR (mg/dL)',
  upcr_mg_mg: 'UPCR (mg/mg)',
  uca_cr_mg_mg: 'UCa/Cr (mg/mg)',
  free_water_deficit_l: 'Free-water deficit (L)',
  sodium_deficit_mmol: 'Na deficit (mmol)',
  bun_from_urea: 'BUN from urea',
  maintenance: 'Maintenance (Holliday–Segar)',
  deficit: 'Deficit replacement',
  plan: 'Plan',
  egfr: 'eGFR',
  k: 'K constant',
}
const label = (k: string) => LABEL[k] ?? k.replace(/_/g, ' ')

/** Generic, readable rendering of a calculator's output object. */
export function ResultView({ data, depth = 0 }: { data: unknown; depth?: number }): ReactNode {
  if (data == null) return null
  if (typeof data !== 'object') return <span>{String(data)}</span>
  if (Array.isArray(data)) {
    return (
      <ul className="kb-sub" style={{ paddingInlineStart: 18, margin: 0 }}>
        {data.map((x, i) => (
          <li key={i}>{typeof x === 'object' ? <ResultView data={x} depth={depth + 1} /> : String(x)}</li>
        ))}
      </ul>
    )
  }
  const entries = Object.entries(data as Record<string, unknown>).filter(([k]) => k !== 'units' && k !== 'note_fa')
  const values = entries.filter(([k, v]) => !FORMULA_KEYS.has(k) && (typeof v !== 'object' || v === null))
  const nested = entries.filter(([, v]) => v && typeof v === 'object')
  const notes = entries.filter(([k, v]) => FORMULA_KEYS.has(k) && typeof v === 'string')
  const noteFa = (data as Record<string, unknown>).note_fa
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {values.map(([k, v]) => (
        <div key={k} className="kb-kv">
          <span>{label(k)}</span>
          <b>{typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)}</b>
        </div>
      ))}
      {nested.map(([k, v]) => (
        <div key={k} className="kb-result" style={{ background: depth ? '#fff' : undefined }}>
          <strong style={{ fontSize: 13.5 }}>{label(k)}</strong>
          <ResultView data={v} depth={depth + 1} />
        </div>
      ))}
      {notes.map(([k, v]) => (
        <div key={k} className={k === 'warning' ? 'kb-note' : k === 'interpretation' || k === 'classification' ? 'kb-sub' : 'kb-formula'}>
          {k === 'interpretation' || k === 'classification' ? <b style={{ direction: 'ltr', display: 'block', textAlign: 'left' }}>{String(v)}</b> : String(v)}
        </div>
      ))}
      {typeof noteFa === 'string' && <div className="kb-note">{noteFa}</div>}
    </div>
  )
}
