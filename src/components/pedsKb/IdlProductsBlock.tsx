// «فرآورده‌های ایران (IDL)» — the Iran Drug List products for one drug:
// form, strength, route, access level, Essential/Vital badges. availability
// and per_volume_ml are editable inline (a liquid with no volume is skipped
// by the dose tool until the volume is filled in from the bottle).
import { useEffect, useState } from 'react'
import { listIdlProducts, updateIdlProduct, type Availability, type IdlProduct } from '../../lib/api/pedsKb'
import { C } from '../../lib/pedsKb'
import { AVAIL_FA, errorText, strengthLabel } from '../../lib/pedsKbForm'

const AVAIL_TONE: Record<Availability, string> = { listed: '', available: 'green', shortage: 'amber', unavailable: 'red' }

export function IdlRow({ p, onSaved }: { p: IdlProduct; onSaved: (p: IdlProduct) => void }) {
  const [vol, setVol] = useState(p.perVolumeMl != null ? String(p.perVolumeMl) : '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const needsVolume = C.isLiquidForm(p.dosageForm) && p.perVolumeMl == null && p.strengthValue != null

  async function save(patch: { availability?: Availability; perVolumeMl?: number | null }) {
    setBusy(true)
    setErr(null)
    try {
      onSaved(await updateIdlProduct(p.id, patch))
    } catch (e) {
      setErr(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const volNum = vol.trim() === '' ? null : Number(vol)
  const volDirty = (volNum ?? null) !== (p.perVolumeMl ?? null) && (volNum === null || (Number.isFinite(volNum) && volNum > 0))

  return (
    <li className="kb-item">
      <div className="kb-item-head">
        <b>
          {p.genericName} — {p.dosageForm}
        </b>
        <span className="kb-chips">
          {p.essential && <span className="kb-chip blue">Essential</span>}
          {p.vital && <span className="kb-chip red">Vital</span>}
          {p.accessLevel && <span className="kb-chip">{p.accessLevel}</span>}
          <span className={`kb-chip ${AVAIL_TONE[p.availability]}`}>{AVAIL_FA[p.availability]}</span>
        </span>
      </div>
      <div className="kb-row" style={{ fontSize: 13.5 }}>
        <span>
          قدرت: <b className="kb-ltr">{strengthLabel(p)}</b>
        </span>
        {p.route && (
          <span>
            راه مصرف: <b className="kb-ltr">{p.route}</b>
          </span>
        )}
        {p.brandNames && <span className="kb-src kb-ltr">{p.brandNames}</span>}
      </div>
      {p.accessNote && <span className="kb-src">{p.accessNote}</span>}
      {needsVolume && <div className="kb-note">حجم این فرآورده مایع در IDL ثبت نشده؛ تا حجم (mL) را از روی شیشه وارد نکنید، ابزار دوز آن را محاسبه نمی‌کند.</div>}
      <div className="kb-row">
        <label className="kb-inline">
          وضعیت
          <select value={p.availability} disabled={busy} onChange={(e) => void save({ availability: e.target.value as Availability })}>
            {(Object.keys(AVAIL_FA) as Availability[]).map((a) => (
              <option key={a} value={a}>
                {AVAIL_FA[a]}
              </option>
            ))}
          </select>
        </label>
        {(C.isLiquidForm(p.dosageForm) || p.perVolumeMl != null) && (
          <label className="kb-inline">
            per mL
            <input inputMode="decimal" placeholder="e.g. 5" value={vol} onChange={(e) => setVol(e.target.value)} aria-label="per_volume_ml" />
            <button type="button" className="kb-btn sm" disabled={!volDirty || busy} onClick={() => void save({ perVolumeMl: volNum })}>
              ذخیره
            </button>
          </label>
        )}
      </div>
      {err && <div className="kb-error">{err}</div>}
    </li>
  )
}

export function IdlProductsBlock({ drug }: { drug: string }) {
  const [rows, setRows] = useState<IdlProduct[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  // IDL generic names are like "Prednisolone"; reference names may carry salts or brackets
  const key = drug.split(/[ (,/]/)[0] ?? drug

  useEffect(() => {
    let alive = true
    setRows(null)
    setError(null)
    listIdlProducts(key)
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setError(errorText(e)))
    return () => {
      alive = false
    }
  }, [key])

  const visible = (rows ?? []).filter((p) => showAll || p.availability !== 'unavailable')
  return (
    <section className="kb-card" dir="rtl">
      <h3>
        فرآورده‌های ایران (IDL)
        <span className="kb-chip">{rows ? rows.length : '…'}</span>
      </h3>
      <p className="kb-sub">از فهرست رسمی داروهای ایران (IDL 1405/04/10). در فهرست بودن به معنی موجود بودن در داروخانه نیست.</p>
      {error && <div className="kb-error">{error}</div>}
      {rows && !rows.length && <p className="kb-sub">با نام «{key}» در IDL پیدا نشد — نام ژنریک را همان‌طور که در IDL آمده جستجو کنید.</p>}
      {rows && rows.some((p) => p.availability === 'unavailable') && (
        <button type="button" className="kb-btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowAll((x) => !x)}>
          {showAll ? 'پنهان کردن ناموجودها' : 'نمایش ناموجودها'}
        </button>
      )}
      <ul className="kb-list">
        {visible.map((p) => (
          <IdlRow key={p.id} p={p} onSaved={(n) => setRows((prev) => (prev ?? []).map((x) => (x.id === n.id ? n : x)))} />
        ))}
      </ul>
    </section>
  )
}
