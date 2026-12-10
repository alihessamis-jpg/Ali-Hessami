import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAttendingConsults } from '../lib/api/attendingConsults'
import { consultStage, STAGE_LABEL, type ConsultStage } from '../lib/consults'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/debugError'
import type { AttendingConsult } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'

// Consults (/consults): every consult, newest first, with where it stands —
// draft (your opinion not written), awaiting the attending, or ready to compare.

type Filter = 'all' | ConsultStage

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'awaiting_attending', label: 'Awaiting attending' },
  { id: 'complete', label: 'Ready to compare' },
  { id: 'draft', label: 'Draft' },
]

function title(c: AttendingConsult) {
  return c.patientName?.trim() || c.chiefComplaint?.trim() || c.consultQuestion?.trim() || 'Consult'
}

export function ConsultsPage() {
  const [consults, setConsults] = useState<AttendingConsult[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')

  useEffect(() => {
    listAttendingConsults()
      .then(setConsults)
      .catch((err) => setError(describeError(err)))
  }, [])

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (consults ?? []).filter((c) => {
      if (filter !== 'all' && consultStage(c) !== filter) return false
      if (!needle) return true
      return [c.patientName, c.ward, c.consultQuestion, c.chiefComplaint, c.diagnosisFinal, c.yourAssessment, c.attendingApproach, c.attendingName]
        .some((v) => (v ?? '').toLowerCase().includes(needle))
    })
  }, [consults, filter, q])

  const counts = useMemo(() => {
    const out: Record<Filter, number> = { all: 0, draft: 0, awaiting_attending: 0, complete: 0 }
    for (const c of consults ?? []) {
      out.all++
      out[consultStage(c)]++
    }
    return out
  }, [consults])

  return (
    <div className="np-page cn-page">
      <header className="cn-top">
        <div>
          <h1>Consults</h1>
          <p className="np-small fa">مشاوره‌ی بیماران بستری: نظر من، نظر استاد، مقایسه و تحلیل با منابع</p>
        </div>
        <Link to="/consults/new" className="np-btn sm">
          + New consult
        </Link>
      </header>

      <div className="cn-filters" role="group" aria-label="Filter consults">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
            {f.label} <small>{counts[f.id]}</small>
          </button>
        ))}
      </div>
      <input className="cn-search" type="search" dir="auto" placeholder="Search consults…" value={q} onChange={(e) => setQ(e.target.value)} />

      {error && <p className="form-error">{error}</p>}
      {!consults && !error && <NephronLoader compact />}
      {consults && rows.length === 0 && (
        <p className="np-small">{consults.length === 0 ? 'No consults yet.' : 'Nothing matches.'}</p>
      )}

      <ul className="cn-list">
        {rows.map((c) => {
          const stage = consultStage(c)
          return (
            <li key={c.id}>
              <Link to={`/consults/${c.id}`} className="cn-row">
                <div className="cn-row-top">
                  <b dir="auto">{title(c)}</b>
                  <span className={`cn-stage ${stage}`}>{STAGE_LABEL[stage]}</span>
                </div>
                <div className="cn-row-meta" dir="ltr">
                  <bdi className="fa">{toShamsi(c.consultDate)}</bdi>
                  {[c.patientAge, c.ward].filter(Boolean).map((m) => (
                    <span key={m}> · {m}</span>
                  ))}
                  {c.aiConversationId && <span className="cn-ai-chip">✨ analyzed</span>}
                </div>
                {(c.consultQuestion || c.diagnosisFinal) && (
                  <p dir="auto">{c.diagnosisFinal ? `Dx: ${c.diagnosisFinal}` : c.consultQuestion}</p>
                )}
              </Link>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
