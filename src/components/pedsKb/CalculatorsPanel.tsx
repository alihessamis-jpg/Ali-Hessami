// «ماشین‌حساب‌ها» — one card per calculator. Pure calculators run on the
// device with the shared calc.ts (same numbers as the MCP server and the
// assistant); growth and development use the shared tool handlers because
// they read the WHO LMS / milestone tables.
import { useState } from 'react'
import { C } from '../../lib/pedsKb'
import { runKb } from '../../lib/api/pedsKb'
import { Fields, ResultView } from './kbUi'
import { errorText, toArgs, type FieldDef, type Values } from '../../lib/pedsKbForm'

interface CalcDef {
  id: string
  title: string
  sub: string
  fields: FieldDef[]
  run: (a: Record<string, unknown>) => unknown | Promise<unknown>
  ready: (a: Record<string, unknown>) => boolean
}

const num = (k: string, label: string): FieldDef => ({ key: k, label })

const CALCS: CalcDef[] = [
  {
    id: 'egfr',
    title: 'eGFR',
    sub: 'Bedside Schwartz · CKiD U25 (creatinine / cystatin C) · KDIGO G',
    fields: [num('age_years', 'سن (سال)'), { key: 'sex', label: 'جنس', kind: 'sex' }, num('height_cm', 'قد (cm)'), num('scr_mg_dl', 'SCr (mg/dL)'), num('cystatin_c_mg_l', 'Cystatin C (mg/L)')],
    ready: (a) => a.age_years != null && !!a.sex && a.height_cm != null && (a.scr_mg_dl != null || a.cystatin_c_mg_l != null),
    run: (a) => C.egfr(a as Parameters<typeof C.egfr>[0]),
  },
  {
    id: 'bsa',
    title: 'BSA / BMI',
    sub: 'Mosteller',
    fields: [num('weight_kg', 'وزن (kg)'), num('height_cm', 'قد (cm)')],
    ready: (a) => a.weight_kg != null && a.height_cm != null,
    run: (a) => C.bsaBmi(a.weight_kg as number, a.height_cm as number),
  },
  {
    id: 'fluids',
    title: 'مایع نگهدارنده و کمبود',
    sub: 'Holliday–Segar · deficit · bolus',
    fields: [num('weight_kg', 'وزن (kg)'), num('dehydration_percent', 'دهیدراتاسیون (%)'), num('bolus_ml_per_kg', 'Bolus (mL/kg)')],
    ready: (a) => a.weight_kg != null,
    run: (a) => C.fluids(a as Parameters<typeof C.fluids>[0]),
  },
  {
    id: 'ag',
    title: 'اسید–باز و آنیون گپ',
    sub: "AG · albumin-corrected AG · delta ratio · Winter's formula",
    fields: [num('na', 'Na'), num('cl', 'Cl'), num('hco3', 'HCO3'), num('albumin_g_dl', 'Albumin (g/dL)'), num('paco2', 'PaCO2')],
    ready: (a) => a.na != null && a.cl != null && a.hco3 != null,
    run: (a) => C.renalCalcs(a as Record<string, number>),
  },
  {
    id: 'urine',
    title: 'شاخص‌های ادراری',
    sub: 'FENa · FEUrea · Urine AG · TTKG',
    fields: [
      num('na', 'Na سرم'), num('k', 'K سرم'), num('scr_mg_dl', 'SCr'), num('measured_osm', 'Osm سرم'), num('purea', 'Urea پلاسما'),
      num('una', 'UNa'), num('uk', 'UK'), num('ucl', 'UCl'), num('ucr_mg_dl', 'UCr (mg/dL)'), num('uurea', 'U urea'), num('uosm', 'U osm'),
    ],
    ready: () => true,
    run: (a) => {
      // only the urine indices: drop the serum-only outputs this card isn't about
      const o = C.renalCalcs(a as Record<string, number>) as Record<string, unknown>
      for (const k of ['anion_gap', 'winters_expected_paco2', 'sodium_deficit_mmol', 'free_water_deficit_l']) delete o[k]
      return o
    },
  },
  {
    id: 'phos',
    title: 'فسفات، پروتئین و کلسیم ادرار',
    sub: 'TRP · TmP/GFR · UPCR · UCa/Cr',
    fields: [num('phos', 'P سرم (mg/dL)'), num('scr_mg_dl', 'SCr'), num('uphos', 'UP (mg/dL)'), num('ucr_mg_dl', 'UCr (mg/dL)'), num('uprot_mg_dl', 'U protein (mg/dL)'), num('uca_mg_dl', 'UCa (mg/dL)')],
    ready: (a) => a.ucr_mg_dl != null,
    run: (a) => C.renalCalcs(a as Record<string, number>),
  },
  {
    id: 'na',
    title: 'کمبود سدیم / آب آزاد',
    sub: 'Na deficit · free-water deficit · glucose-corrected Na · osmolality',
    fields: [num('na', 'Na'), num('weight_kg', 'وزن (kg)'), num('target_na', 'Na هدف'), num('glucose_mg_dl', 'Glucose'), num('urea_mg_dl', 'Urea'), num('bun_mg_dl', 'BUN'), num('measured_osm', 'Osm اندازه‌گیری‌شده')],
    ready: (a) => a.na != null,
    run: (a) => {
      const o = C.renalCalcs(a as Record<string, number>) as Record<string, unknown>
      delete o.winters_expected_paco2
      return o
    },
  },
  {
    id: 'growth',
    title: 'رشد (WHO z-score)',
    sub: 'WHO 2006 (0–5 y) · WHO 2007 (5–19 y) · mid-parental height',
    fields: [
      { key: 'sex', label: 'جنس', kind: 'sex' }, num('age_years', 'سن (سال)'), num('weight_kg', 'وزن (kg)'), num('height_cm', 'قد (cm)'),
      num('ofc_cm', 'دور سر (cm)'), { key: 'measured_lying', label: 'خوابیده اندازه‌گیری شده؟', kind: 'bool' }, num('father_height_cm', 'قد پدر'), num('mother_height_cm', 'قد مادر'),
    ],
    ready: (a) => !!a.sex && a.age_years != null,
    run: (a) => runKb('growth_assess', a),
  },
  {
    id: 'dev',
    title: 'تکامل',
    sub: 'Milestones by (corrected) age · red flags',
    fields: [num('age_months', 'سن (ماه)'), num('gestational_weeks', 'سن حاملگی (هفته)')],
    ready: (a) => a.age_months != null,
    run: (a) => runKb('development_check', a),
  },
]

function CalcCard({ def }: { def: CalcDef }) {
  const [values, setValues] = useState<Values>({})
  const [result, setResult] = useState<unknown>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const args = toArgs(def.fields, values)
  const ready = def.ready(args)

  async function go() {
    setBusy(true)
    setError(null)
    try {
      setResult(await def.run(args))
    } catch (e) {
      setError(errorText(e))
      setResult(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="kb-card">
      <h3>{def.title}</h3>
      <p className="kb-sub" dir="ltr" style={{ textAlign: 'right' }}>
        {def.sub}
      </p>
      <Fields idPrefix={`kb-${def.id}`} defs={def.fields} values={values} onChange={setValues} />
      <div className="kb-row">
        <button type="button" className="kb-btn" disabled={!ready || busy} onClick={() => void go()}>
          {busy ? '…' : 'محاسبه'}
        </button>
        {result != null && (
          <button type="button" className="kb-btn ghost sm" onClick={() => { setValues({}); setResult(null) }}>
            پاک کردن
          </button>
        )}
      </div>
      {error && <div className="kb-error">{error}</div>}
      {result != null && (
        <div className="kb-result">
          {def.id === 'dev' ? <DevelopmentView data={result} /> : <ResultView data={result} />}
        </div>
      )}
    </section>
  )
}

function DevelopmentView({ data }: { data: unknown }) {
  const d = data as { age_used_months: number; corrected: boolean; note?: string; expected_by_now?: Record<string, { milestone: string; milestone_fa?: string; age_months: number }[]>; red_flags?: { milestone: string }[]; textbook?: { source: string; pages: string | null; snippet?: string; heading?: string }[] }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div className="kb-kv">
        <span>سن استفاده‌شده</span>
        <b>{d.age_used_months} mo{d.corrected ? ' (corrected)' : ''}</b>
      </div>
      {d.note && <div className="kb-note">{d.note}</div>}
      {d.expected_by_now &&
        Object.entries(d.expected_by_now).map(([dom, ms]) => (
          <div key={dom}>
            <strong style={{ fontSize: 13 }}>{dom.replace(/_/g, ' ')}</strong>
            <ul className="kb-sub" style={{ margin: 0, paddingInlineStart: 18 }}>
              {ms.map((m, i) => (
                <li key={i}>
                  {m.milestone_fa || m.milestone} <span className="kb-mono">({m.age_months} mo)</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      {d.textbook?.map((t, i) => (
        <div key={i} className="kb-item">
          <span className="kb-src">
            {t.source}
            {t.pages ? ` · ص ${t.pages}` : ''}
          </span>
          <div className="kb-snip" dir="auto">{t.snippet || t.heading}</div>
        </div>
      ))}
    </div>
  )
}

export function CalculatorsPanel() {
  return (
    <div className="kb-grid">
      {CALCS.map((c) => (
        <CalcCard key={c.id} def={c} />
      ))}
    </div>
  )
}
