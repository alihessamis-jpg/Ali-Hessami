// «دارویاب» — the drug reference (Harriet Lane monograph, same source as the
// Reference page) plus the Iranian products from the IDL, and a queue of
// liquid products still missing their volume.
import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { listIdlMissingVolume, runKb, type IdlProduct } from '../../lib/api/pedsKb'
import { IdlProductsBlock, IdlRow } from './IdlProductsBlock'
import { errorText } from '../../lib/pedsKbForm'

interface DrugRef {
  medication?: string
  drug_class?: string
  trade_names?: string
  pediatric_dose?: string
  dose_kg?: string
  neonatal_dose?: string
  max_dose?: string
  frequency?: string
  renal_adjustment?: string
  how_supplied?: string
  citation?: string
}
interface Lookup {
  reference: DrugRef[]
  protocol_hits: { source: string; kind: string; pages: string | null; snippet?: string; heading?: string }[]
}

export function DrugFinderPanel({ initialDrug, onDose }: { initialDrug?: string; onDose: (drug: string) => void }) {
  const [q, setQ] = useState(initialDrug ?? '')
  const [drug, setDrug] = useState(initialDrug ?? '')
  const [res, setRes] = useState<Lookup | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [missing, setMissing] = useState<IdlProduct[] | null>(null)

  useEffect(() => {
    if (!drug) return
    let alive = true
    setBusy(true)
    setError(null)
    runKb<Lookup>('drug_lookup', { drug, limit: 2 })
      .then((r) => alive && setRes(r))
      .catch((e) => alive && setError(errorText(e)))
      .finally(() => alive && setBusy(false))
    return () => {
      alive = false
    }
  }, [drug])

  function submit(e: FormEvent) {
    e.preventDefault()
    setDrug(q.trim())
  }

  const ref = res?.reference?.[0]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <form className="kb-card" onSubmit={submit}>
        <h3>دارویاب</h3>
        <div className="kb-row">
          <input className="kb-input kb-ltr" style={{ flex: 1, minWidth: 180 }} placeholder="Generic name, e.g. prednisolone" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="kb-btn" type="submit" disabled={!q.trim() || busy}>
            جستجو
          </button>
        </div>
        <div className="kb-row">
          <Link className="kb-btn ghost sm" to="/peds-kb?tab=ref" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
            مرجع کامل داروها (Reference)
          </Link>
          <button type="button" className="kb-btn ghost sm" onClick={() => listIdlMissingVolume().then(setMissing).catch((e) => setError(errorText(e)))}>
            مایع‌های بدون حجم
          </button>
        </div>
      </form>

      {error && <div className="kb-error">{error}</div>}
      {busy && <p className="kb-sub">در حال جستجو…</p>}

      {drug && res && (
        <>
          {ref ? (
            <section className="kb-card">
              <h3 dir="ltr" style={{ justifyContent: 'flex-end' }}>
                {ref.medication}
              </h3>
              {ref.drug_class && <p className="kb-sub kb-ltr">{ref.drug_class}</p>}
              <div className="kb-result">
                {(
                  [
                    ['Pediatric dose', ref.pediatric_dose ?? ref.dose_kg],
                    ['Neonatal', ref.neonatal_dose],
                    ['Max dose', ref.max_dose],
                    ['Frequency', ref.frequency],
                    ['Renal adjustment', ref.renal_adjustment],
                    ['How supplied', ref.how_supplied],
                  ] as const
                )
                  .filter(([, v]) => v)
                  .map(([k, v]) => (
                    <div key={k} className="kb-ltr" style={{ fontSize: 13.5, lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>
                      <b>{k}:</b> {String(v).slice(0, 1200)}
                    </div>
                  ))}
                {ref.citation && <span className="kb-src kb-ltr">{ref.citation}</span>}
              </div>
              <button type="button" className="kb-btn" style={{ alignSelf: 'flex-start' }} onClick={() => onDose(drug)}>
                محاسبه دوز و نسخه
              </button>
            </section>
          ) : (
            <p className="kb-sub">در مرجع دارو پیدا نشد.</p>
          )}
          {res.protocol_hits?.length > 0 && (
            <section className="kb-card">
              <h3>در پروتکل‌ها / فارماکوپه</h3>
              <ul className="kb-list">
                {res.protocol_hits.map((h, i) => (
                  <li key={i} className="kb-item">
                    <span className="kb-src">
                      {h.source}
                      {h.pages ? ` · ص ${h.pages}` : ''}
                    </span>
                    <div className="kb-snip" dir="auto">{h.snippet || h.heading}</div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <IdlProductsBlock drug={ref?.medication ?? drug} />
        </>
      )}

      {missing && (
        <section className="kb-card warn">
          <h3>
            فرآورده‌های مایع بدون حجم <span className="kb-chip amber">{missing.length}</span>
          </h3>
          <p className="kb-sub">ابزار دوز این‌ها را تا وقتی حجم (mL) وارد نشود محاسبه نمی‌کند. حجم را از روی برچسب شیشه وارد کنید (مثلاً 15 mg / 5 mL → 5).</p>
          <ul className="kb-list">
            {missing.map((p) => (
              <IdlRow key={p.id} p={p} onSaved={(n) => setMissing((prev) => (prev ?? []).map((x) => (x.id === n.id ? n : x)).filter((x) => x.perVolumeMl == null))} />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
