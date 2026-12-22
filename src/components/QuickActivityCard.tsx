// Today page: log a journal club / presentation / conference in one line, so
// the Academic CV fills itself instead of needing a trip to Academic Activity.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { addAcademicActivity } from '../lib/api/academicActivities'
import { describeError } from '../lib/debugError'

const QUICK: Array<{ category: string; label: string; role: string }> = [
  { category: 'Journal Club', label: 'ژورنال‌کلاب', role: 'presenter' },
  { category: 'Presentation', label: 'ارائه / کنفرانس بخش', role: 'presenter' },
  { category: 'Conference', label: 'کنگره / همایش', role: 'attendee' },
  { category: 'Course / Workshop', label: 'کارگاه', role: 'attendee' },
]

export function QuickActivityCard({ today }: { today: string }) {
  const [picked, setPicked] = useState<(typeof QUICK)[number] | null>(null)
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  async function save() {
    if (!picked || !title.trim()) return
    setBusy(true)
    setErr(null)
    try {
      await addAcademicActivity({ category: picked.category, title: title.trim(), role: picked.role, date: today, status: 'completed' })
      setMsg(`✓ «${title.trim()}» ثبت شد`)
      setTitle('')
      setPicked(null)
    } catch (e) {
      setErr(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="np-card np-fade qa-card" dir="rtl">
      <div className="qa-head">
        <h2 className="np-fa">فعالیت علمی امروز</h2>
        <Link to="/academic-activity" className="np-small">
          همه ←
        </Link>
      </div>
      <div className="qa-chips">
        {QUICK.map((q) => (
          <button
            key={q.category}
            type="button"
            className={picked?.category === q.category ? 'np-chip on' : 'np-chip'}
            onClick={() => {
              setPicked(picked?.category === q.category ? null : q)
              setMsg(null)
            }}
          >
            {q.label}
          </button>
        ))}
      </div>
      {picked && (
        <div className="qa-row">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="عنوان (مثلاً مقالهٔ C3G در JASN)"
            dir="auto"
            onKeyDown={(e) => e.key === 'Enter' && void save()}
          />
          <button type="button" className="np-btn sm" onClick={() => void save()} disabled={busy || !title.trim()}>
            {busy ? '…' : 'ثبت'}
          </button>
        </div>
      )}
      {msg && <p className="np-small">{msg}</p>}
      {err && <p className="form-error">{err}</p>}
    </section>
  )
}
