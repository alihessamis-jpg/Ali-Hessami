// Patient-page pieces of «پایگاه دانش اطفال»:
//  - WhoZScoreCard: WHO z-score + percentile for every growth_entries row, with a z trend chart
//  - EgfrUnderCr: eGFR (CKiD U25 + bedside Schwartz) and KDIGO G under a creatinine
//  - LabInterpretCard: «تفسیر» runs lab_interpret on the latest panel
//  - DoseButton: «محاسبه دوز» opens the dose tool pre-filled with weight and eGFR
// Same shared calculators as the MCP server and the assistant.
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { lmsFrom, loadLmsTables, runKb } from '../../lib/api/pedsKb'
import { ageYearsAt, egfrFor, latestPanel, normSex, zFor, type GrowthMeas, type ZResult } from '../../lib/pedsKb'
import { toShamsi } from '../../lib/shamsi'
import type { GrowthEntry, LabEntry, Patient } from '../../types/domain'
import { ResultView } from './kbUi'
import { ageAt, errorText, isCreatinine } from '../../lib/pedsKbForm'

// ------------------------------------------------------------------ eGFR under creatinine
export function EgfrUnderCr({ entry, patient, heightCm }: { entry: LabEntry; patient: Patient; heightCm: number | null }) {
  if (!isCreatinine(entry.test) || entry.value == null) return null
  const e = egfrFor(ageAt(patient, entry.date), normSex(patient.sex), heightCm, entry.value)
  if (!e) return <div className="kb-egfr">eGFR: قد / جنس / سن لازم است</div>
  return (
    <div className="kb-egfr" title={`Height ${heightCm} cm (latest)`}>
      eGFR <b>{e.ckid}</b> (CKiD U25) · <b>{e.bedside}</b> (bedside) · <b>{e.stage}</b>
    </div>
  )
}

// ------------------------------------------------------------------ dose button
export function DoseButton({ drug, weight, egfr }: { drug: string; weight: number | null; egfr: number | null }) {
  const navigate = useNavigate()
  const q = new URLSearchParams({ tab: 'dose', from: 'patient', drug: drug.split(/[ (,/]/)[0] ?? drug })
  if (weight != null) q.set('weight', String(weight))
  if (egfr != null) q.set('egfr', String(egfr))
  return (
    <button type="button" className="kb-btn sm" onClick={() => navigate(`/peds-kb?${q.toString()}`)} title={`وزن ${weight ?? '—'} kg · eGFR ${egfr ?? '—'}`}>
      محاسبه دوز
    </button>
  )
}

// ------------------------------------------------------------------ lab interpretation
export function LabInterpretCard({ patient, entries, heightCm, weightKg }: { patient: Patient; entries: LabEntry[]; heightCm: number | null; weightKg: number | null }) {
  const panel = useMemo(() => latestPanel(entries), [entries])
  const [out, setOut] = useState<Record<string, unknown> | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!panel.results.length) return null

  async function run() {
    setBusy(true)
    setError(null)
    try {
      const age = ageAt(patient, panel.date)
      const sex = normSex(patient.sex)
      setOut(
        await runKb<Record<string, unknown>>('lab_interpret', {
          results: panel.results,
          ...(age != null ? { age_years: age } : {}),
          ...(sex ? { sex } : {}),
          ...(heightCm ? { height_cm: heightCm } : {}),
          ...(weightKg ? { weight_kg: weightKg } : {}),
        }),
      )
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const results = (out?.results ?? []) as { analyte: string; value: number; unit?: string; flag: string; range?: string; range_source?: string; warning?: string }[]
  const excerpts = (out?.reference_excerpts ?? []) as { source: string; chapter?: string; pages: string | null; text: string }[]
  return (
    <section className="kb-card" dir="rtl" style={{ marginBottom: 14 }}>
      <div className="kb-item-head">
        <h3>تفسیر آخرین پنل ({panel.date ? toShamsi(panel.date) : ''})</h3>
        <button type="button" className="kb-btn" disabled={busy} onClick={() => void run()}>
          {busy ? '…' : 'تفسیر'}
        </button>
      </div>
      <p className="kb-sub">{panel.results.length} آزمایش · با محدوده‌های مرجع مرکز (پایگاه دانش) و محاسبات مشتق‌شده.</p>
      {error && <div className="kb-error">{error}</div>}
      {out && (
        <>
          <div className="kb-table-wrap">
            <table className="kb-table">
              <thead>
                <tr>
                  <th>Test</th>
                  <th>Value</th>
                  <th>Flag</th>
                  <th>Range</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr key={r.analyte}>
                    <td className="ltr">{r.analyte}</td>
                    <td className="ltr">
                      {r.value} {r.unit ?? ''}
                    </td>
                    <td className="ltr">
                      <span className={`kb-chip ${/CRITICAL/.test(r.flag) ? 'red' : r.flag === 'high' || r.flag === 'low' ? 'amber' : r.flag === 'normal' ? 'green' : ''}`}>{r.flag}</span>
                      {r.warning && <div className="kb-src">{r.warning}</div>}
                    </td>
                    <td className="ltr">
                      {r.range ?? '—'}
                      {r.range_source && <div className="kb-src">{r.range_source}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="kb-result">
            <strong>محاسبات</strong>
            <ResultView data={out.derived} />
            {out.egfr != null && <ResultView data={{ egfr: out.egfr }} />}
          </div>
          {typeof out.note === 'string' && <div className="kb-note kb-ltr">{out.note}</div>}
          {excerpts.map((x, i) => (
            <details key={i} className="kb-item">
              <summary className="kb-src">
                {x.source} · {x.chapter}
                {x.pages ? ` · ص ${x.pages}` : ''}
              </summary>
              <div className="kb-snip" dir="auto">{x.text}</div>
            </details>
          ))}
        </>
      )}
    </section>
  )
}

// ------------------------------------------------------------------ WHO z-scores
const MEAS: { key: GrowthMeas; label: string; color: string }[] = [
  { key: 'height', label: 'Height', color: '#1d64e0' },
  { key: 'weight', label: 'Weight', color: '#16865e' },
  { key: 'bmi', label: 'BMI', color: '#c47a06' },
  { key: 'ofc', label: 'OFC', color: '#9b3dd0' },
]
type RowZ = { date: string; age: number } & Partial<Record<GrowthMeas, ZResult | { note: string }>>

export function WhoZScoreCard({ patient, entries }: { patient: Patient; entries: GrowthEntry[] }) {
  const sex = normSex(patient.sex)
  const [rows, setRows] = useState<RowZ[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const usable = useMemo(
    () => (patient.dob ? entries.filter((e) => e.heightCm != null || e.weightKg != null || e.headCircCm != null).sort((a, b) => a.date.localeCompare(b.date)) : []),
    [entries, patient.dob],
  )

  useEffect(() => {
    if (!sex || !patient.dob || !usable.length) return
    let alive = true
    const ages = usable.map((e) => ageYearsAt(patient.dob!, e.date))
    loadLmsTables(sex, ages, ['height', 'weight', 'bmi', 'ofc'])
      .then((t) => {
        if (!alive) return
        setRows(
          usable.map((e, i) => {
            const age = ages[i]
            const r: RowZ = { date: e.date, age }
            const one = (m: GrowthMeas, x: number | null | undefined) => {
              if (x == null) return
              const p = lmsFrom(t, m, age)
              r[m] = p
                ? zFor(m, x, p, age)
                : { note: m === 'weight' ? 'WHO: no weight-for-age after 10 y' : m === 'ofc' ? 'WHO OFC: 0–5 y only' : 'out of range' }
            }
            one('height', e.heightCm)
            one('weight', e.weightKg)
            one('ofc', e.headCircCm)
            if (e.weightKg != null && e.heightCm != null) one('bmi', e.weightKg / (e.heightCm / 100) ** 2)
            return r
          }),
        )
      })
      .catch((err) => alive && setError(errorText(err)))
    return () => {
      alive = false
    }
  }, [sex, patient.dob, usable])

  // the Growth tab already asks for DOB and sex when they're missing
  if (!patient.dob || !sex || !usable.length) return null

  const chart = (rows ?? []).map((r) => ({
    label: r.age < 2 ? `${Math.round(r.age * 12)}mo` : `${r.age.toFixed(1)}y`,
    ...Object.fromEntries(MEAS.map((m) => [m.key, r[m.key] && 'z' in r[m.key]! ? (r[m.key] as ZResult).z : null])),
  }))
  const present = MEAS.filter((m) => chart.some((c) => (c as Record<string, unknown>)[m.key] != null))

  return (
    <section className="kb-card" dir="rtl" style={{ marginBottom: 14 }}>
      <h3>
        WHO z-score و صدک <span className="kb-chip">{usable.length}</span>
      </h3>
      <p className="kb-sub kb-ltr" style={{ textAlign: 'right' }}>
        WHO 2006 (0–5 y) · WHO 2007 (5–19 y) · LMS: z = ((X/M)^L − 1) / (L·S)
      </p>
      {error && <div className="kb-error">{error}</div>}
      {!rows && !error && <p className="kb-sub">در حال محاسبه…</p>}
      {rows && present.length > 0 && chart.length > 1 && (
        <div style={{ width: '100%', height: 200, direction: 'ltr' }}>
          <ResponsiveContainer>
            <LineChart data={chart} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e3e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis domain={[-4, 4]} ticks={[-3, -2, 0, 2, 3]} tick={{ fontSize: 11 }} />
              <ReferenceLine y={-2} stroke="#d97706" strokeDasharray="4 3" />
              <ReferenceLine y={2} stroke="#d97706" strokeDasharray="4 3" />
              <ReferenceLine y={0} stroke="#94a3b8" />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {present.map((m) => (
                <Line key={m.key} type="monotone" dataKey={m.key} name={m.label} stroke={m.color} strokeWidth={2} dot={{ r: 3 }} connectNulls />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      {rows && (
        <div className="kb-table-wrap">
          <table className="kb-table">
            <thead>
              <tr>
                <th>تاریخ</th>
                <th>سن</th>
                {MEAS.map((m) => (
                  <th key={m.key}>{m.label} z (P)</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...rows].reverse().map((r) => (
                <tr key={r.date}>
                  <td>{toShamsi(r.date)}</td>
                  <td className="ltr">{r.age.toFixed(2)} y</td>
                  {MEAS.map((m) => {
                    const v = r[m.key]
                    if (!v) return <td key={m.key}>—</td>
                    if ('note' in v) return <td key={m.key} className="ltr kb-src">{v.note}</td>
                    const bad = Math.abs(v.z) > 2
                    return (
                      <td key={m.key} className="ltr" title={v.classification}>
                        <b style={{ color: bad ? '#b3261e' : undefined }}>{v.z}</b> <span className="kb-src">(P{v.percentile})</span>
                        {v.classification !== 'Normal' && <div className="kb-src">{v.classification}</div>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
