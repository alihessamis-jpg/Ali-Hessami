import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listPatients } from '../lib/api/patients'
import { listLabEntriesForPatients } from '../lib/api/labs'
import { listActiveMedicationsForPatients } from '../lib/api/medications'
import { listActiveReminders } from '../lib/api/reminders'
import { buildHandoff, HANDOFF_LABS, medLine, type HandoffLab, type HandoffPatient } from '../lib/handoff'
import { localIsoDate } from '../lib/dailyVerse'
import { formatAge } from '../lib/patientAge'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/debugError'
import type { LabEntry, Medication, Patient, PatientReminder } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'

type Scope = 'inpatient' | 'active'

interface Loaded {
  patients: Patient[]
  labs: LabEntry[]
  meds: Medication[]
  reminders: PatientReminder[]
}

const TREND_MARK = { up: '↑', down: '↓', same: '→' } as const

function daysAgo(date: string, today: string): string {
  const d = Math.round((Date.parse(today) - Date.parse(date)) / 86_400_000)
  if (!Number.isFinite(d) || d <= 0) return 'today'
  return `${d}d`
}

function LabChip({ lab, today }: { lab: HandoffLab; today: string }) {
  return (
    <span className="ho-lab">
      <b>{lab.short}</b> {lab.value}
      {lab.trend && (
        <span className={`ho-trend ${lab.trend}`} title={lab.previous != null ? `previous ${lab.previous}` : undefined}>
          {TREND_MARK[lab.trend]}
          {lab.previous != null && <small>({lab.previous})</small>}
        </span>
      )}
      <small className="ho-age">{daysAgo(lab.date, today)}</small>
    </span>
  )
}

function PatientBlock({ row, today }: { row: HandoffPatient; today: string }) {
  const p = row.patient
  const sex = (p.sex ?? '').trim().toLowerCase().startsWith('f') ? 'F' : (p.sex ?? '').trim().toLowerCase().startsWith('m') ? 'M' : null
  const meta = [p.bed ? `Bed ${p.bed}` : null, formatAge(p.age), sex, row.hospitalDay ? `HD ${row.hospitalDay}` : null].filter(Boolean)
  return (
    <article className="ho-card">
      <header className="ho-card-head">
        <Link to={`/patients/${p.id}`} className="ho-name" dir="auto">
          {p.name}
        </Link>
        <span className="ho-meta">{meta.join(' · ')}</span>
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
        <h3>Meds</h3>
        {row.meds.length === 0 ? (
          <span className="ho-none">—</span>
        ) : (
          <ul className="ho-list" dir="ltr">
            {row.meds.map((m) => (
              <li key={m.id}>{medLine(m)}</li>
            ))}
          </ul>
        )}
      </section>

      <section className="ho-sec">
        <h3>To-do</h3>
        {row.reminders.length === 0 ? (
          <span className="ho-none">—</span>
        ) : (
          <ul className="ho-list">
            {row.reminders.map((r) => (
              <li key={r.id} className={r.overdue ? 'overdue' : r.eventDate === today ? 'due' : ''}>
                <span dir="auto">{r.title}</span> <small className="fa">{toShamsi(r.eventDate)}</small>
                {r.overdue && <small className="ho-flag">overdue</small>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="ho-sec ho-plan">
        <h3>Plan</h3>
        <span className="ho-lines" aria-hidden="true" />
      </section>
    </article>
  )
}

/**
 * Ward handoff sheet: every inpatient (or every active patient) on one page —
 * latest labs with the change since the previous value, active meds and open
 * reminders. Built only from the chart; printable. Nothing here goes to the
 * AI assistant.
 */
export function HandoffPage() {
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState<Scope>('inpatient')
  const today = localIsoDate(new Date())

  useEffect(() => {
    let alive = true
    ;(async () => {
      const all = await listPatients()
      const active = all.filter((p) => p.careStatus === 'inpatient' || p.careStatus === 'outpatient')
      const ids = active.map((p) => p.id)
      const [labs, meds, reminders] = await Promise.all([
        listLabEntriesForPatients(ids, HANDOFF_LABS),
        listActiveMedicationsForPatients(ids).catch(() => [] as Medication[]),
        listActiveReminders().catch(() => [] as PatientReminder[]),
      ])
      if (alive) setData({ patients: active, labs, meds, reminders })
    })().catch((e) => alive && setError(describeError(e)))
    return () => {
      alive = false
    }
  }, [])

  // print: hide the app chrome while this page is open
  useEffect(() => {
    document.documentElement.classList.add('handoff-open')
    return () => document.documentElement.classList.remove('handoff-open')
  }, [])

  const rows = useMemo(() => {
    if (!data) return []
    const patients = scope === 'inpatient' ? data.patients.filter((p) => p.careStatus === 'inpatient') : data.patients
    return buildHandoff({ ...data, patients }, today)
  }, [data, scope, today])

  return (
    <div className="np-page ho-page">
      <header className="ho-top">
        <div>
          <h1>Ward Handoff</h1>
          <p dir="ltr">
            <bdi className="fa">{toShamsi(today, 'long')}</bdi> · {rows.length} patient{rows.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="ho-actions">
          <div className="ho-seg" role="group" aria-label="Patients to include">
            <button type="button" className={scope === 'inpatient' ? 'on' : ''} onClick={() => setScope('inpatient')}>
              Inpatient
            </button>
            <button type="button" className={scope === 'active' ? 'on' : ''} onClick={() => setScope('active')}>
              All active
            </button>
          </div>
          <button type="button" className="np-btn sm" onClick={() => window.print()} disabled={!data}>
            Print
          </button>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {!data && !error && <NephronLoader compact />}
      {data && rows.length === 0 && <p className="np-small">No {scope === 'inpatient' ? 'inpatients' : 'active patients'} right now.</p>}

      <div className="ho-grid">
        {rows.map((r) => (
          <PatientBlock key={r.patient.id} row={r} today={today} />
        ))}
      </div>
    </div>
  )
}
