import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listPatients } from '../lib/api/patients'
import { listLabEntriesForPatients } from '../lib/api/labs'
import { listActiveMedicationsForPatients } from '../lib/api/medications'
import { listActiveReminders, setReminderDone } from '../lib/api/reminders'
import { addProgressNote, listRecentNotesForPatients } from '../lib/api/notes'
import { buildHandoff, HANDOFF_LABS, medLine, type HandoffLab, type HandoffPatient } from '../lib/handoff'
import { isNewToday, labsLine, loadSeen, notesByPatient, orderForRounds, planPreview, saveSeen, type PatientNotes } from '../lib/rounds'
import { localIsoDate } from '../lib/dailyVerse'
import { formatAge } from '../lib/patientAge'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/debugError'
import type { LabEntry, Medication, Patient, PatientReminder, ProgressNote } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'
import { AutoTextarea } from '../components/AutoTextarea'

interface Loaded {
  patients: Patient[]
  labs: LabEntry[]
  meds: Medication[]
  reminders: PatientReminder[]
  notes: ProgressNote[]
}

const TREND_MARK = { up: '↑', down: '↓', same: '→' } as const

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function LabChip({ lab, today }: { lab: HandoffLab; today: string }) {
  const fresh = isNewToday(lab, today)
  return (
    <span className={`ho-lab${fresh ? ' rd-new' : ''}`} title={fresh ? 'Recorded today' : `Recorded ${lab.date}`}>
      <b>{lab.short}</b> {lab.value}
      {lab.trend && (
        <span className={`ho-trend ${lab.trend}`}>
          {TREND_MARK[lab.trend]}
          {lab.previous != null && <small>({lab.previous})</small>}
        </span>
      )}
    </span>
  )
}

interface Draft {
  weight: string
  bp: string
  uo: string
  S: string
  O: string
  A: string
  P: string
}
const EMPTY: Draft = { weight: '', bp: '', uo: '', S: '', O: '', A: '', P: '' }

function QuickNote({
  row,
  previous,
  today,
  onSaved,
  onCancel,
}: {
  row: HandoffPatient
  previous: ProgressNote | null
  today: string
  onSaved: (n: ProgressNote) => void
  onCancel: () => void
}) {
  const [d, setD] = useState<Draft>(EMPTY)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const set = (k: keyof Draft) => (e: { target: { value: string } }) => setD((x) => ({ ...x, [k]: e.target.value }))
  const labs = labsLine(row.labs, row.egfr)
  const empty = !d.S.trim() && !d.O.trim() && !d.A.trim() && !d.P.trim() && !d.weight.trim() && !d.bp.trim() && !d.uo.trim()

  async function save() {
    setSaving(true)
    setErr(null)
    try {
      const w = Number.parseFloat(d.weight.replace(',', '.'))
      const note = await addProgressNote({
        patientId: row.patient.id,
        date: today,
        weight: Number.isFinite(w) && w > 0 ? w : null,
        bp: d.bp.trim() || null,
        uo: d.uo.trim() || null,
        S: d.S.trim() || null,
        O: d.O.trim() || null,
        A: d.A.trim() || null,
        P: d.P.trim() || null,
      })
      onSaved(note)
    } catch (e) {
      setErr(describeError(e))
      setSaving(false)
    }
  }

  return (
    <div className="rd-note">
      <div className="rd-vitals">
        <label>
          <span>Weight (kg)</span>
          <input inputMode="decimal" value={d.weight} onChange={set('weight')} />
        </label>
        <label>
          <span>BP</span>
          <input value={d.bp} onChange={set('bp')} dir="ltr" />
        </label>
        <label>
          <span>UO</span>
          <input value={d.uo} onChange={set('uo')} dir="ltr" />
        </label>
      </div>
      <label className="rd-fld">
        <span>S</span>
        <AutoTextarea value={d.S} onChange={set('S')} dir="auto" />
      </label>
      <label className="rd-fld">
        <span>O</span>
        <AutoTextarea value={d.O} onChange={set('O')} dir="auto" />
      </label>
      {labs && (
        <button type="button" className="rd-link" onClick={() => setD((x) => ({ ...x, O: x.O.trim() ? `${x.O.trim()}\n${labs}` : labs }))}>
          + Insert labs
        </button>
      )}
      <label className="rd-fld">
        <span>A</span>
        <AutoTextarea value={d.A} onChange={set('A')} dir="auto" />
      </label>
      <label className="rd-fld">
        <span>P</span>
        <AutoTextarea value={d.P} onChange={set('P')} dir="auto" />
      </label>
      {previous?.P?.trim() && (
        <button type="button" className="rd-link" onClick={() => setD((x) => ({ ...x, P: previous.P!.trim() }))}>
          + Copy last plan
        </button>
      )}
      {err && <p className="form-error">{err}</p>}
      <div className="rd-note-actions">
        <button type="button" className="np-btn sm ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="np-btn sm" onClick={save} disabled={saving || empty}>
          {saving ? 'Saving…' : 'Save note'}
        </button>
      </div>
    </div>
  )
}

function RoundCard({
  row,
  notes,
  seen,
  today,
  composing,
  onToggleSeen,
  onCompose,
  onNoteSaved,
  onReminderDone,
}: {
  row: HandoffPatient
  notes: PatientNotes
  seen: boolean
  today: string
  composing: boolean
  onToggleSeen: () => void
  onCompose: (open: boolean) => void
  onNoteSaved: (n: ProgressNote) => void
  onReminderDone: (id: string) => void
}) {
  const p = row.patient
  const sex = (p.sex ?? '').trim().toLowerCase().startsWith('f') ? 'F' : (p.sex ?? '').trim().toLowerCase().startsWith('m') ? 'M' : null
  const meta = [p.bed ? `Bed ${p.bed}` : null, formatAge(p.age), sex, row.hospitalDay ? `HD ${row.hospitalDay}` : null].filter(Boolean)
  const newLabs = row.labs.filter((l) => isNewToday(l, today)).length
  const last = planPreview(notes.previous)
  const todays = planPreview(notes.today)

  return (
    <article className={`ho-card rd-card${seen ? ' rd-seen' : ''}`}>
      <header className="rd-head">
        <button
          type="button"
          className={`rd-check${seen ? ' on' : ''}`}
          onClick={onToggleSeen}
          aria-pressed={seen}
          aria-label={seen ? `Mark ${p.name} as not seen` : `Mark ${p.name} as seen`}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12.5l4.2 4.2L19 7" />
          </svg>
        </button>
        <div className="rd-who">
          <Link to={`/patients/${p.id}`} className="ho-name" dir="auto">
            {p.name}
          </Link>
          <span className="ho-meta">{meta.join(' · ')}</span>
        </div>
        <div className="rd-badges">
          {newLabs > 0 && <span className="rd-badge new">{newLabs} new lab{newLabs === 1 ? '' : 's'}</span>}
          {notes.today && <span className="rd-badge ok">Note ✓</span>}
        </div>
      </header>

      {p.diagnosis && (
        <p className="ho-dx" dir="auto">
          {p.diagnosis}
        </p>
      )}

      <section className="ho-sec">
        <h3>Labs</h3>
        {row.labs.length === 0 ? (
          <span className="ho-none">—</span>
        ) : (
          <div className="ho-labs">
            {row.labs.map((l) => (
              <LabChip key={l.test} lab={l} today={today} />
            ))}
            {row.egfr != null && (
              <span className="ho-lab" title="Bedside Schwartz, from the latest Cr and the recorded height">
                <b>eGFR</b> {row.egfr}
              </span>
            )}
          </div>
        )}
      </section>

      <section className="ho-sec">
        <h3>{todays ? 'Today' : 'Last plan'}</h3>
        {todays || last ? (
          <div className="rd-plan">
            {!todays && notes.previous && <small className="fa">{toShamsi(notes.previous.date)}</small>}
            {(todays ?? last)!.a && (
              <p dir="auto">
                <b>A:</b> {(todays ?? last)!.a}
              </p>
            )}
            {(todays ?? last)!.p && (
              <p dir="auto">
                <b>P:</b> {(todays ?? last)!.p}
              </p>
            )}
          </div>
        ) : (
          <span className="ho-none">—</span>
        )}
      </section>

      <section className="ho-sec">
        <h3>To-do</h3>
        {row.reminders.length === 0 ? (
          <span className="ho-none">—</span>
        ) : (
          <ul className="rd-todo">
            {row.reminders.map((r) => (
              <li key={r.id} className={r.overdue ? 'overdue' : r.eventDate === today ? 'due' : ''}>
                <button type="button" onClick={() => onReminderDone(r.id)} aria-label={`Mark done: ${r.title}`}>
                  <span className="rd-box" aria-hidden="true" />
                  <span dir="auto">{r.title}</span>
                  <small className="fa">{toShamsi(r.eventDate)}</small>
                  {r.overdue && <small className="ho-flag">overdue</small>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {row.meds.length > 0 && (
        <details className="rd-meds">
          <summary>Meds ({row.meds.length})</summary>
          <ul className="ho-list" dir="ltr">
            {row.meds.map((m) => (
              <li key={m.id}>{medLine(m)}</li>
            ))}
          </ul>
        </details>
      )}

      {composing ? (
        <QuickNote row={row} previous={notes.previous} today={today} onSaved={onNoteSaved} onCancel={() => onCompose(false)} />
      ) : (
        <div className="rd-actions">
          {notes.today ? (
            <Link to={`/patients/${p.id}?tab=notes`} className="np-btn sm ghost">
              Edit today's note
            </Link>
          ) : (
            <button type="button" className="np-btn sm" onClick={() => onCompose(true)}>
              Quick note
            </button>
          )}
          <Link to={`/patients/${p.id}`} className="np-btn sm ghost">
            Open chart
          </Link>
        </div>
      )}
    </article>
  )
}

/**
 * Morning rounds: every inpatient as a card — latest labs (new today
 * highlighted) with their change, the last note's assessment and plan,
 * open to-dos you can tick off, active meds, and a quick SOAP note.
 * "Seen" ticks are kept on this device for today only. Built only from
 * the chart; nothing here goes to the AI assistant.
 */
export function RoundsPage() {
  const today = localIsoDate(new Date())
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [seen, setSeen] = useState<Set<string>>(() => loadSeen(today))
  const [hideSeen, setHideSeen] = useState(false)
  const [composing, setComposing] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    ;(async () => {
      const patients = (await listPatients()).filter((p) => p.careStatus === 'inpatient')
      const ids = patients.map((p) => p.id)
      const [labs, meds, reminders, notes] = await Promise.all([
        listLabEntriesForPatients(ids, HANDOFF_LABS),
        listActiveMedicationsForPatients(ids).catch(() => [] as Medication[]),
        listActiveReminders().catch(() => [] as PatientReminder[]),
        listRecentNotesForPatients(ids, addDays(today, -30)).catch(() => [] as ProgressNote[]),
      ])
      if (alive) setData({ patients, labs, meds, reminders, notes })
    })().catch((e) => alive && setError(describeError(e)))
    return () => {
      alive = false
    }
  }, [today])

  const rows = useMemo(() => (data ? buildHandoff(data, today) : []), [data, today])
  const notes = useMemo(() => notesByPatient(data?.notes ?? [], today), [data, today])
  const ordered = useMemo(() => {
    const o = orderForRounds(rows, seen)
    return hideSeen ? o.filter((r) => !seen.has(r.patient.id)) : o
  }, [rows, seen, hideSeen])
  const seenCount = rows.filter((r) => seen.has(r.patient.id)).length

  function toggleSeen(id: string, value?: boolean) {
    setSeen((prev) => {
      const next = new Set(prev)
      const on = value ?? !next.has(id)
      if (on) next.add(id)
      else next.delete(id)
      saveSeen(today, next)
      return next
    })
  }

  function onNoteSaved(n: ProgressNote) {
    setData((d) => (d ? { ...d, notes: [n, ...d.notes] } : d))
    setComposing(null)
    toggleSeen(n.patientId, true)
  }

  async function onReminderDone(id: string) {
    const before = data
    setData((d) => (d ? { ...d, reminders: d.reminders.filter((r) => r.id !== id) } : d))
    try {
      await setReminderDone(id, true)
    } catch (e) {
      setData(before)
      setError(describeError(e))
    }
  }

  const empty = data && rows.length === 0

  return (
    <div className="np-page ho-page rd-page">
      <header className="ho-top">
        <div>
          <h1>Rounds</h1>
          <p dir="ltr">
            <bdi className="fa">{toShamsi(today, 'long')}</bdi>
            {data && !empty && (
              <>
                {' '}
                · {seenCount}/{rows.length} seen
              </>
            )}
          </p>
        </div>
        <div className="ho-actions">
          {data && !empty && (
            <div className="ho-seg" role="group" aria-label="Show">
              <button type="button" className={!hideSeen ? 'on' : ''} onClick={() => setHideSeen(false)}>
                All
              </button>
              <button type="button" className={hideSeen ? 'on' : ''} onClick={() => setHideSeen(true)}>
                To see
              </button>
            </div>
          )}
          <Link to="/patients/handoff" className="np-btn sm ghost">
            Handoff
          </Link>
        </div>
      </header>

      {data && !empty && (
        <div className="rd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={rows.length} aria-valuenow={seenCount} aria-label="Patients seen">
          <span style={{ width: `${(seenCount / rows.length) * 100}%` }} />
        </div>
      )}

      {error && <p className="form-error">{error}</p>}
      {!data && !error && <NephronLoader />}
      {empty && <p className="np-small">No inpatients right now.</p>}
      {data && !empty && hideSeen && ordered.length === 0 && <p className="rd-done">همه‌ی بیماران دیده شدند ✓</p>}

      <div className="ho-grid">
        {ordered.map((r) => (
          <RoundCard
            key={r.patient.id}
            row={r}
            notes={notes.get(r.patient.id) ?? { today: null, previous: null }}
            seen={seen.has(r.patient.id)}
            today={today}
            composing={composing === r.patient.id}
            onToggleSeen={() => toggleSeen(r.patient.id)}
            onCompose={(open) => setComposing(open ? r.patient.id : null)}
            onNoteSaved={onNoteSaved}
            onReminderDone={onReminderDone}
          />
        ))}
      </div>
    </div>
  )
}
