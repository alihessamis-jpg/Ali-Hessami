import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listPatients } from '../lib/api/patients'
import { addReminder, listActiveReminders, listRemindersInRange, rescheduleReminder, setReminderDone, type ActiveReminder } from '../lib/api/reminders'
import { listHdSessionsInRange } from '../lib/api/hdSessions'
import {
  addDaysIso,
  agenda,
  buildEvents,
  groupByDate,
  isoOfJalaali,
  jalaaliOfIso,
  KIND_LABEL,
  monthBounds,
  shiftMonth,
  type CalEvent,
} from '../lib/clinicCalendar'
import { jalaaliMonthGrid, SHAMSI_MONTHS, SHAMSI_WEEKDAYS, toPersianDigits, toShamsi } from '../lib/shamsi'
import { localIsoDate } from '../lib/dailyVerse'
import { describeError } from '../lib/debugError'
import type { HdSession, Patient, ReminderType } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'

type View = 'month' | 'agenda'

const WEEKDAY_LONG = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه']

function dayTitle(iso: string): string {
  const { jy, jm, jd } = jalaaliOfIso(iso)
  const wd = new Date(`${iso}T12:00:00Z`).getUTCDay()
  return `${WEEKDAY_LONG[wd]} ${toPersianDigits(jd)} ${SHAMSI_MONTHS[jm - 1]} ${toPersianDigits(jy)}`
}

function relDay(iso: string, today: string): string | null {
  if (iso === today) return 'Today'
  if (iso === addDaysIso(today, 1)) return 'Tomorrow'
  if (iso === addDaysIso(today, -1)) return 'Yesterday'
  return null
}

function EventRow({
  ev,
  today,
  onDone,
  onMove,
}: {
  ev: CalEvent
  today: string
  onDone: (ev: CalEvent) => void
  onMove: (ev: CalEvent, date: string) => void
}) {
  const [moving, setMoving] = useState(false)
  const base = ev.date < today ? today : ev.date
  const quick: Array<[string, string]> = [
    ['Tomorrow', addDaysIso(today, 1)],
    ['+1w', addDaysIso(base, 7)],
    ['+2w', addDaysIso(base, 14)],
    ['+1m', addDaysIso(base, 30)],
  ]
  if (ev.overdue) quick.unshift(['Today', today])
  return (
    <li className={`cal-ev k-${ev.kind}${ev.done ? ' done' : ''}${ev.overdue ? ' overdue' : ''}`}>
      <div className="cal-ev-main">
        {ev.reminderId ? (
          <button
            type="button"
            className={`cal-tick${ev.done ? ' on' : ''}`}
            onClick={() => onDone(ev)}
            aria-pressed={ev.done}
            aria-label={ev.done ? `Mark not done: ${ev.title}` : `Mark done: ${ev.title}`}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M5 12.5l4.2 4.2L19 7" />
            </svg>
          </button>
        ) : (
          <span className="cal-dot" aria-hidden="true" />
        )}
        <div className="cal-ev-txt">
          <span className="cal-ev-title" dir="auto">
            {ev.title}
          </span>
          <span className="cal-ev-meta">
            <span className="cal-kind">{KIND_LABEL[ev.kind]}</span>
            <Link to={`/patients/${ev.patientId}${ev.reminderId ? '?tab=reminders' : ''}`} dir="auto">
              {ev.patientName}
            </Link>
            {ev.overdue && <small className="ho-flag">overdue · {toShamsi(ev.date)}</small>}
          </span>
        </div>
        {ev.reminderId && !ev.done && (
          <button type="button" className="cal-move-btn" onClick={() => setMoving((m) => !m)} aria-expanded={moving}>
            Move
          </button>
        )}
      </div>
      {moving && (
        <div className="cal-move">
          {quick.map(([label, date]) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setMoving(false)
                onMove(ev, date)
              }}
            >
              {label}
              <small className="fa">{toShamsi(date)}</small>
            </button>
          ))}
          <label className="cal-pick">
            <span>Pick…</span>
            <input
              type="date"
              defaultValue={ev.date}
              onChange={(e) => {
                if (e.target.value) {
                  setMoving(false)
                  onMove(ev, e.target.value)
                }
              }}
            />
          </label>
        </div>
      )}
    </li>
  )
}

function AddReminder({
  date,
  patients,
  onAdded,
  onCancel,
}: {
  date: string
  patients: Patient[]
  onAdded: () => void
  onCancel: () => void
}) {
  const [patientId, setPatientId] = useState('')
  const [type, setType] = useState<ReminderType>('follow_up')
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [day, setDay] = useState(date)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => setDay(date), [date])

  async function save() {
    setSaving(true)
    setErr(null)
    try {
      await addReminder({ patientId, type, title: title.trim(), note: note.trim() || null, eventDate: day, done: false })
      onAdded()
    } catch (e) {
      setErr(describeError(e))
      setSaving(false)
    }
  }

  return (
    <div className="cal-add">
      <label>
        <span>Patient</span>
        <select value={patientId} onChange={(e) => setPatientId(e.target.value)}>
          <option value="">Choose…</option>
          {patients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.careStatus === 'inpatient' ? ' (inpatient)' : ''}
            </option>
          ))}
        </select>
      </label>
      <div className="cal-add-row">
        <label>
          <span>Type</span>
          <select value={type} onChange={(e) => setType(e.target.value as ReminderType)}>
            <option value="follow_up">Follow-up</option>
            <option value="surgery">Surgery</option>
            <option value="custom">Reminder</option>
          </select>
        </label>
        <label>
          <span>
            Date <bdi className="fa">{toShamsi(day)}</bdi>
          </span>
          <input type="date" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
        </label>
      </div>
      <label>
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" placeholder="e.g. Clinic visit + UA" />
      </label>
      <label>
        <span>Note</span>
        <input value={note} onChange={(e) => setNote(e.target.value)} dir="auto" />
      </label>
      {err && <p className="form-error">{err}</p>}
      <div className="cal-add-actions">
        <button type="button" className="np-btn sm ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="button" className="np-btn sm" onClick={save} disabled={saving || !patientId || !title.trim()}>
          {saving ? 'Saving…' : 'Add'}
        </button>
      </div>
    </div>
  )
}

/**
 * Clinic calendar: follow-up visits, surgeries and reminders on a Shamsi
 * month grid (with admissions and HD sessions as history markers), an
 * agenda of the next 30 days, and the overdue list. Reminders can be ticked
 * off, moved to another day or added from here; everything is from the chart.
 */
export function CalendarPage() {
  const today = localIsoDate(new Date())
  const t = jalaaliOfIso(today)
  const [view, setView] = useState<View>('month')
  const [ym, setYm] = useState({ jy: t.jy, jm: t.jm })
  const [selected, setSelected] = useState(today)
  const [patients, setPatients] = useState<Patient[] | null>(null)
  const [monthReminders, setMonthReminders] = useState<ActiveReminder[]>([])
  const [hd, setHd] = useState<HdSession[]>([])
  const [open, setOpen] = useState<ActiveReminder[]>([])
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)

  const bounds = useMemo(() => monthBounds(ym.jy, ym.jm), [ym])
  // the agenda needs the next 30 days even when they spill into next month
  const range = useMemo(() => {
    const agendaEnd = addDaysIso(today, 29)
    return { from: bounds.from < today ? bounds.from : today, to: bounds.to > agendaEnd ? bounds.to : agendaEnd }
  }, [bounds, today])
  const key = `${range.from}:${range.to}:${reloadTick}`

  useEffect(() => {
    let alive = true
    ;(async () => {
      const [pts, rem, sessions, active] = await Promise.all([
        listPatients(),
        listRemindersInRange(range.from, range.to),
        listHdSessionsInRange(range.from, range.to).catch(() => [] as HdSession[]),
        listActiveReminders().catch(() => [] as ActiveReminder[]),
      ])
      if (!alive) return
      setPatients(pts)
      setMonthReminders(rem)
      setHd(sessions)
      setOpen(active)
      setLoadedKey(key)
    })().catch((e) => alive && setError(describeError(e)))
    return () => {
      alive = false
    }
  }, [range, key])

  const events = useMemo(
    () => buildEvents({ reminders: monthReminders, patients: patients ?? [], hdSessions: hd, today, range }),
    [monthReminders, patients, hd, today, range],
  )
  const byDay = useMemo(() => groupByDate(events), [events])
  const overdue = useMemo(
    () =>
      buildEvents({ reminders: open.filter((r) => r.eventDate < today), patients: patients ?? [], hdSessions: [], today }).filter(
        (e) => e.overdue,
      ),
    [open, patients, today],
  )
  const upcoming = useMemo(() => agenda(events, today, 30), [events, today])
  const activePatients = useMemo(
    () => (patients ?? []).filter((p) => p.careStatus === 'inpatient' || p.careStatus === 'outpatient').sort((a, b) => a.name.localeCompare(b.name)),
    [patients],
  )

  const reload = useCallback(() => setReloadTick((n) => n + 1), [])

  async function onDone(ev: CalEvent) {
    if (!ev.reminderId) return
    const id = ev.reminderId
    const next = !ev.done
    setMonthReminders((rs) => rs.map((r) => (r.id === id ? { ...r, done: next } : r)))
    setOpen((rs) => (next ? rs.filter((r) => r.id !== id) : rs))
    try {
      await setReminderDone(id, next)
    } catch (e) {
      setError(describeError(e))
      reload()
    }
  }

  async function onMove(ev: CalEvent, date: string) {
    if (!ev.reminderId || date === ev.date) return
    const id = ev.reminderId
    try {
      await rescheduleReminder(id, date)
    } catch (e) {
      setError(describeError(e))
    }
    reload()
  }

  function goMonth(by: number) {
    const n = shiftMonth(ym.jy, ym.jm, by)
    setYm(n)
    setSelected(n.jy === t.jy && n.jm === t.jm ? today : isoOfJalaali(n.jy, n.jm, 1))
    setAdding(false)
  }
  function goToday() {
    setYm({ jy: t.jy, jm: t.jm })
    setSelected(today)
    setAdding(false)
  }

  const days = jalaaliMonthGrid(ym.jy, ym.jm)
  const selectedEvents = byDay.get(selected) ?? []
  const loading = loadedKey == null && !error
  const isThisMonth = ym.jy === t.jy && ym.jm === t.jm

  return (
    <div className="np-page cal-page">
      <header className="ho-top">
        <div>
          <h1>Calendar</h1>
          <p>
            <bdi className="fa">{dayTitle(today)}</bdi>
          </p>
        </div>
        <div className="ho-seg" role="group" aria-label="View">
          <button type="button" className={view === 'month' ? 'on' : ''} onClick={() => setView('month')}>
            Month
          </button>
          <button type="button" className={view === 'agenda' ? 'on' : ''} onClick={() => setView('agenda')}>
            Next 30 days
          </button>
        </div>
      </header>

      {error && <p className="form-error">{error}</p>}
      {loading && <NephronLoader />}

      {!loading && overdue.length > 0 && (
        <section className="cal-card cal-overdue">
          <h2>
            Overdue <span>{overdue.length}</span>
          </h2>
          <ul className="cal-list">
            {overdue.map((ev) => (
              <EventRow key={ev.key} ev={ev} today={today} onDone={onDone} onMove={onMove} />
            ))}
          </ul>
        </section>
      )}

      {!loading && view === 'month' && (
        <>
          <section className="cal-card">
            <div className="cal-nav">
              <button type="button" onClick={() => goMonth(-1)} aria-label="Previous month">
                ‹
              </button>
              <strong className="fa">
                {SHAMSI_MONTHS[ym.jm - 1]} {toPersianDigits(ym.jy)}
              </strong>
              <button type="button" onClick={() => goMonth(1)} aria-label="Next month">
                ›
              </button>
              {!isThisMonth && (
                <button type="button" className="cal-today" onClick={goToday}>
                  Today
                </button>
              )}
            </div>
            <div className="cal-grid" dir="rtl">
              {SHAMSI_WEEKDAYS.map((w, i) => (
                <span key={w} className={`cal-wd${i === 6 ? ' fri' : ''}`}>
                  {w}
                </span>
              ))}
              {days.map((d, i) => {
                if (d == null) return <span key={`e${i}`} className="cal-day empty" />
                const iso = isoOfJalaali(ym.jy, ym.jm, d)
                const evs = byDay.get(iso) ?? []
                const kinds = [...new Set(evs.filter((e) => !e.done || e.kind === 'hd').map((e) => e.kind))].slice(0, 4)
                const hasOverdue = evs.some((e) => e.overdue)
                return (
                  <button
                    key={iso}
                    type="button"
                    className={`cal-day${iso === today ? ' today' : ''}${iso === selected ? ' sel' : ''}${hasOverdue ? ' late' : ''}${i % 7 === 6 ? ' fri' : ''}`}
                    onClick={() => {
                      setSelected(iso)
                      setAdding(false)
                    }}
                    aria-label={`${dayTitle(iso)}${evs.length ? `, ${evs.length} item${evs.length === 1 ? '' : 's'}` : ''}`}
                  >
                    <span className="n">{toPersianDigits(d)}</span>
                    <span className="dots">
                      {kinds.map((k) => (
                        <i key={k} className={`k-${k}`} />
                      ))}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className="cal-legend" aria-hidden="true">
              {(['follow_up', 'surgery', 'custom', 'admission', 'hd'] as const).map((k) => (
                <span key={k}>
                  <i className={`k-${k}`} /> {KIND_LABEL[k]}
                </span>
              ))}
            </div>
          </section>

          <section className="cal-card">
            <div className="cal-day-head">
              <h2>
                <bdi className="fa">{dayTitle(selected)}</bdi>
                {relDay(selected, today) && <small>{relDay(selected, today)}</small>}
              </h2>
              {!adding && (
                <button type="button" className="np-btn sm" onClick={() => setAdding(true)}>
                  + Add
                </button>
              )}
            </div>
            {adding && (
              <AddReminder
                date={selected}
                patients={activePatients}
                onCancel={() => setAdding(false)}
                onAdded={() => {
                  setAdding(false)
                  reload()
                }}
              />
            )}
            {selectedEvents.length === 0 && !adding ? (
              <p className="cal-empty">Nothing scheduled.</p>
            ) : (
              <ul className="cal-list">
                {selectedEvents.map((ev) => (
                  <EventRow key={ev.key} ev={ev} today={today} onDone={onDone} onMove={onMove} />
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {!loading && view === 'agenda' && (
        <section className="cal-card">
          {upcoming.length === 0 ? (
            <p className="cal-empty">No follow-ups or reminders in the next 30 days.</p>
          ) : (
            upcoming.map((d) => (
              <div key={d.date} className="cal-agenda-day">
                <h3>
                  <bdi className="fa">{dayTitle(d.date)}</bdi>
                  {relDay(d.date, today) && <small>{relDay(d.date, today)}</small>}
                </h3>
                <ul className="cal-list">
                  {d.events.map((ev) => (
                    <EventRow key={ev.key} ev={ev} today={today} onDone={onDone} onMove={onMove} />
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      )}
    </div>
  )
}
