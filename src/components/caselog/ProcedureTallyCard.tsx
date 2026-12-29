import { useEffect, useState } from 'react'
import { listProcedureTallies, setProcedureTallyCount } from '../../lib/api/procedureTally'
import { newSinceBaseline, tallyTotal, type ProcedureTally, type TallyEntry } from '../../lib/procedureTally'
import { toPersianDigits } from '../../lib/shamsi'

/** «پروسیجرهای دوره فلوشیپ» — running totals at the top of Case Log. */
export function ProcedureTallyCard({ entries }: { entries: TallyEntry[] }) {
  const [tallies, setTallies] = useState<ProcedureTally[]>([])
  const [editing, setEditing] = useState<string | null>(null)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listProcedureTallies()
      .then(setTallies)
      .catch(() => setTallies([]))
  }, [])

  if (tallies.length === 0) return null

  async function save(t: ProcedureTally) {
    const n = Number(value.replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))))
    if (!Number.isFinite(n) || n < 0) return
    setError(null)
    try {
      const updated = await setProcedureTallyCount(t.id, n)
      setTallies((prev) => prev.map((x) => (x.id === t.id ? updated : x)))
      setEditing(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ذخیره نشد')
    }
  }

  return (
    <section className="np-card np-fade pt-card" dir="rtl" style={{ animationDelay: '.06s' }}>
      <div className="np-head">
        <h2 className="np-fa">پروسیجرهای دوره فلوشیپ</h2>
        <span className="np-small">پروسیجرهای جدیدی که در Case Log ثبت کنید خودکار اضافه می‌شوند</span>
      </div>
      <div className="pt-grid">
        {tallies.map((t) => {
          const total = tallyTotal(entries, t)
          const added = newSinceBaseline(entries, t)
          return (
            <div key={t.id} className="pt-item">
              {editing === t.id ? (
                <form
                  className="pt-edit"
                  onSubmit={(e) => {
                    e.preventDefault()
                    void save(t)
                  }}
                >
                  <input
                    inputMode="numeric"
                    autoFocus
                    aria-label={`تعداد ${t.labelFa ?? t.procedure}`}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                  <button type="submit" className="np-btn">ذخیره</button>
                  <button type="button" className="np-chip" onClick={() => setEditing(null)}>انصراف</button>
                </form>
              ) : (
                <button
                  type="button"
                  className="pt-num"
                  title="ویرایش تعداد"
                  onClick={() => {
                    setEditing(t.id)
                    setValue(String(total))
                  }}
                >
                  {toPersianDigits(String(total))}
                </button>
              )}
              <b className="np-fa">{t.labelFa ?? t.procedure}</b>
              <span className="pt-en" dir="ltr">{t.procedure}</span>
              {added > 0 && <span className="np-small">{toPersianDigits(String(added))} مورد از Case Log</span>}
            </div>
          )
        })}
      </div>
      {error && <p className="form-error">{error}</p>}
    </section>
  )
}
