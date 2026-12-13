// «دوز و نسخه» — weight + drug + dose rule → mL or tablets for every Iranian
// (IDL) product, and the Persian prescription line. Arithmetic only: the
// reference text to check against is always shown, rounding >10 % is flagged,
// and liquids with no per_volume_ml are never given a volume.
import { useEffect, useState } from 'react'
import { runKb } from '../../lib/api/pedsKb'
import { roundingWarning, type ProductAmount } from '../../lib/pedsKb'
import { Fields } from './kbUi'
import { errorText, toArgs, type FieldDef, type Values } from '../../lib/pedsKbForm'

const FIELDS: FieldDef[] = [
  { key: 'weight_kg', label: 'وزن (kg)' },
  { key: 'drug', label: 'دارو (generic)', kind: 'text', placeholder: 'prednisolone' },
  { key: 'dose_per_kg', label: 'دوز به ازای kg' },
  { key: 'unit', label: 'واحد', kind: 'select', options: ['mg', 'mcg', 'g', 'unit', 'mEq', 'mmol'].map((u) => ({ value: u, label: u })) },
  {
    key: 'basis',
    label: 'مبنا',
    kind: 'select',
    options: [
      { value: 'per_day', label: 'در روز' },
      { value: 'per_dose', label: 'در هر نوبت' },
    ],
  },
  { key: 'frequency_per_day', label: 'دفعات در روز' },
  { key: 'max_single', label: 'حداکثر هر دوز' },
  { key: 'max_daily', label: 'حداکثر روزانه' },
  { key: 'route', label: 'راه مصرف', kind: 'select', options: [{ value: '', label: '—' }, ...['ORAL', 'IV', 'IM', 'RECTAL'].map((r) => ({ value: r, label: r }))] },
  { key: 'preferred_form', label: 'شکل ترجیحی', kind: 'select', options: [{ value: '', label: '—' }, ...['syrup', 'suspension', 'solution', 'drop', 'tablet', 'capsule', 'vial'].map((r) => ({ value: r, label: r }))] },
  { key: 'duration_days', label: 'مدت (روز)' },
  { key: 'egfr', label: 'eGFR (برای تنظیم کلیوی)' },
]

interface Calc {
  per_dose: number
  per_day: number
  unit: string
  interval_hours: number
  effective_per_kg_per_day: number
  caps_applied: string[]
}
interface DoseOut {
  calculation: Calc
  products?: ProductAmount[] | string
  reference_for_check?: Record<string, string> | null
  renal?: { egfr: number; category: string; adjustment?: string; notes?: string }
  disclaimer: string
}
interface RxOut {
  lines: { drug: string; en: string; fa: string; warnings: string[]; rounding: ProductAmount | null }[]
  footer_fa: string
}

export interface DosePrefill {
  weight?: number | null
  egfr?: number | null
  drug?: string | null
}

export function DosePanel({ prefill }: { prefill?: DosePrefill }) {
  const [values, setValues] = useState<Values>(() => ({
    unit: 'mg',
    basis: 'per_day',
    frequency_per_day: '1',
    weight_kg: prefill?.weight != null ? String(prefill.weight) : '',
    egfr: prefill?.egfr != null ? String(prefill.egfr) : '',
    drug: prefill?.drug ?? '',
  }))
  useEffect(() => {
    if (!prefill) return
    setValues((v) => ({
      ...v,
      ...(prefill.weight != null ? { weight_kg: String(prefill.weight) } : {}),
      ...(prefill.egfr != null ? { egfr: String(prefill.egfr) } : {}),
      ...(prefill.drug ? { drug: prefill.drug } : {}),
    }))
  }, [prefill])

  const [dose, setDose] = useState<DoseOut | null>(null)
  const [rx, setRx] = useState<RxOut | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const a = toArgs(FIELDS, values)
  const ready = a.weight_kg != null && a.dose_per_kg != null && a.frequency_per_day != null && !!a.basis

  async function go() {
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const { preferred_form, duration_days, ...doseArgs } = a
      const [d, r] = await Promise.all([
        runKb<DoseOut>('dose_calculate', doseArgs),
        a.drug
          ? runKb<RxOut>('prescription_draft', {
              weight_kg: a.weight_kg,
              items: [{ ...doseArgs, weight_kg: undefined, egfr: undefined, ...(preferred_form ? { preferred_form } : {}), ...(duration_days ? { duration_days } : {}) }],
            })
          : Promise.resolve(null),
      ])
      setDose(d)
      setRx(r)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  const products = Array.isArray(dose?.products) ? dose!.products : []
  const usable = products.filter((p) => !p.skipped)
  const skipped = products.filter((p) => p.skipped)
  const ref = dose?.reference_for_check
  const line = rx?.lines[0]

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="kb-card">
        <h3>دوز و نسخه</h3>
        <p className="kb-sub">قاعدهٔ دوز را از منبع (پروتکل، فارماکوپه یا Harriet Lane) وارد کنید؛ این ابزار فقط محاسبه می‌کند.</p>
        <Fields idPrefix="kb-dose" defs={FIELDS} values={values} onChange={setValues} />
        <button type="button" className="kb-btn" style={{ alignSelf: 'flex-start' }} disabled={!ready || busy} onClick={() => void go()}>
          {busy ? '…' : 'محاسبه'}
        </button>
        {error && <div className="kb-error">{error}</div>}
      </section>

      {dose && (
        <section className="kb-card">
          <h3>محاسبه</h3>
          <div className="kb-result">
            <div className="kb-big">
              {dose.calculation.per_dose} {dose.calculation.unit} / dose · q{dose.calculation.interval_hours}h
            </div>
            <div className="kb-kv">
              <span>در روز</span>
              <b>
                {dose.calculation.per_day} {dose.calculation.unit}/day
              </b>
            </div>
            <div className="kb-kv">
              <span>دوز مؤثر</span>
              <b>
                {dose.calculation.effective_per_kg_per_day} {dose.calculation.unit}/kg/day
              </b>
            </div>
            <div className="kb-formula">
              {a.basis === 'per_day'
                ? `${a.dose_per_kg} ${dose.calculation.unit}/kg/day × ${a.weight_kg} kg ÷ ${a.frequency_per_day} = per dose`
                : `${a.dose_per_kg} ${dose.calculation.unit}/kg/dose × ${a.weight_kg} kg = per dose`}
              {a.max_single != null ? `\nmax single ${a.max_single}` : ''}
              {a.max_daily != null ? `\nmax daily ${a.max_daily}` : ''}
            </div>
            {dose.calculation.caps_applied.map((c) => (
              <div key={c} className="kb-note kb-ltr">
                {c}
              </div>
            ))}
          </div>

          <h4>فرآورده‌های ایران (IDL)</h4>
          {typeof dose.products === 'string' && <p className="kb-sub">{dose.products}</p>}
          {!a.drug && <p className="kb-sub">برای تبدیل به mL یا قرص، نام دارو را وارد کنید.</p>}
          {usable.length > 0 && (
            <div className="kb-table-wrap">
              <table className="kb-table">
                <thead>
                  <tr>
                    <th>فرآورده</th>
                    <th>مقدار</th>
                    <th>می‌رساند</th>
                    <th>انحراف</th>
                  </tr>
                </thead>
                <tbody>
                  {usable.map((p, i) => {
                    const w = roundingWarning(p)
                    return (
                      <tr key={i}>
                        <td className="ltr">
                          {p.product}
                          {p.availability && p.availability !== 'listed' && <div className="kb-src">{p.availability}</div>}
                          {w && <div className="kb-note" style={{ marginTop: 4 }}>⚠ {w}</div>}
                        </td>
                        <td className="ltr">
                          <b>{p.give_ml != null ? `${p.give_ml} mL` : `${p.give_units} unit(s)`}</b>
                        </td>
                        <td className="ltr">
                          {p.delivers} {dose.calculation.unit}
                        </td>
                        <td className="ltr">{p.deviation_percent}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {skipped.length > 0 && (
            <details>
              <summary className="kb-sub">بدون دوز ({skipped.length}) — چرا؟</summary>
              <ul className="kb-sub" style={{ paddingInlineStart: 18 }}>
                {skipped.map((p, i) => (
                  <li key={i} className="kb-ltr">
                    {p.product}: {p.skipped}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <h4>متن مرجع برای بررسی</h4>
          {ref ? (
            <div className="kb-result">
              {(['pediatric_dose', 'dose_kg', 'max_dose', 'frequency', 'neonatal_dose'] as const)
                .filter((k) => ref[k])
                .map((k) => (
                  <div key={k} className="kb-ltr" style={{ fontSize: 13.5, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                    <b>{k.replace(/_/g, ' ')}:</b> {String(ref[k]).slice(0, 1500)}
                  </div>
                ))}
              {ref.monograph && (
                <details>
                  <summary className="kb-sub">Monograph</summary>
                  <pre className="kb-pre">{ref.monograph}</pre>
                </details>
              )}
              {ref.citation && <span className="kb-src kb-ltr">{ref.citation}</span>}
            </div>
          ) : (
            <p className="kb-sub">{a.drug ? 'متن مرجعی برای این دارو در جدول دارو پیدا نشد — دوز را با منبع خودتان بررسی کنید.' : '—'}</p>
          )}
          {dose.renal && (
            <div className="kb-result">
              <strong>تنظیم کلیوی — eGFR {dose.renal.egfr} · {dose.renal.category}</strong>
              {dose.renal.adjustment && <div className="kb-ltr" style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{dose.renal.adjustment}</div>}
              {dose.renal.notes && <div className="kb-ltr" style={{ whiteSpace: 'pre-wrap', fontSize: 13 }}>{dose.renal.notes}</div>}
            </div>
          )}
          <p className="kb-src kb-ltr">{dose.disclaimer}</p>
        </section>
      )}

      {line && rx && (
        <section className="kb-card">
          <h3>نسخه</h3>
          <div className="kb-rx">
            <div className="kb-rx-en">{line.en}</div>
            <div className="kb-rx-fa">{line.fa}</div>
            {line.warnings.map((w) => (
              <div key={w} className="kb-note kb-ltr">
                ⚠ {w}
              </div>
            ))}
            {line.rounding && roundingWarning(line.rounding) && !line.warnings.length && <div className="kb-note">⚠ {roundingWarning(line.rounding)}</div>}
            <div className="kb-rx-foot">{rx.footer_fa}</div>
          </div>
          <button type="button" className="kb-btn" style={{ alignSelf: 'flex-start' }} onClick={() => void copy(`${line.en}\n${line.fa}\n${rx.footer_fa}`)}>
            {copied ? 'کپی شد ✓' : 'کپی نسخه'}
          </button>
        </section>
      )}
    </div>
  )
}
