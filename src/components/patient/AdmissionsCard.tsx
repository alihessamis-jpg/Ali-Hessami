import { useEffect, useState } from 'react'
import { deleteAdmission, listAdmissions, updateAdmission } from '../../lib/api/admissions'
import { admissionIso } from '../../lib/admissionDate'
import { hospitalDay } from '../../lib/handoff'
import { lengthOfStay } from '../../lib/dischargeSummary'
import { localIsoDate } from '../../lib/dailyVerse'
import { toShamsi } from '../../lib/shamsi'
import { describeError } from '../../lib/debugError'
import { addCaseLogEntry, listCaseLogDatesForPatient } from '../../lib/api/caseLog'
import { CASE_LOG_CATEGORIES, guessCaseLogCategory } from '../../lib/caseLogPresets'
import type { Admission, AdmissionOutcome, Patient } from '../../types/domain'

const OUTCOME_LABEL: Record<AdmissionOutcome, string> = {
  discharged: 'Discharged',
  expired: 'Expired',
  transferred: 'Transferred',
  other: 'Other',
}

function StayRow({
  a,
  fallbackDx,
  logged,
  onLogged,
  onChanged,
  onDeleted,
}: {
  a: Admission
  fallbackDx: string | null
  logged: boolean
  onLogged: (date: string) => void
  onChanged: (a: Admission) => void
  onDeleted: (id: string) => void
}) {
  const [logOpen, setLogOpen] = useState(false)
  const [logCategory, setLogCategory] = useState(() => guessCaseLogCategory(a.diagnosis ?? fallbackDx))
  const [logBusy, setLogBusy] = useState(false)
  const [logErr, setLogErr] = useState<string | null>(null)

  async function logCase() {
    if (!a.dischargedOn) return
    setLogBusy(true)
    setLogErr(null)
    try {
      await addCaseLogEntry({
        patientId: a.patientId,
        date: a.dischargedOn,
        category: logCategory,
        diagnosis: (a.diagnosis ?? fallbackDx ?? '').trim() || '—',
        role: 'managed',
        setting: 'Inpatient',
        procedure: null,
        notes: null,
      })
      onLogged(a.dischargedOn)
      setLogOpen(false)
    } catch (e) {
      setLogErr(describeError(e))
    } finally {
      setLogBusy(false)
    }
  }

  const [editing, setEditing] = useState(false)
  const [discharged, setDischarged] = useState(a.dischargedOn ?? '')
  const [outcome, setOutcome] = useState<AdmissionOutcome | ''>(a.outcome ?? '')
  const [diagnosis, setDiagnosis] = useState(a.diagnosis ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const los = a.dischargedOn ? lengthOfStay(a.admittedOn, a.dischargedOn) : null

  async function save() {
    setBusy(true)
    setErr(null)
    try {
      onChanged(await updateAdmission(a.id, { dischargedOn: discharged || null, outcome: outcome || null, diagnosis: diagnosis.trim() || null }))
      setEditing(false)
    } catch (e) {
      setErr(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!window.confirm('این بستری از سابقه حذف شود؟ (پرونده‌ی بیمار تغییری نمی‌کند)')) return
    setBusy(true)
    try {
      await deleteAdmission(a.id)
      onDeleted(a.id)
    } catch (e) {
      setErr(describeError(e))
      setBusy(false)
    }
  }

  return (
    <li className="adm-row">
      <div className="adm-main">
        <span className="adm-dates fa" dir="rtl">
          <bdi>{toShamsi(a.admittedOn)}</bdi> ← <bdi>{a.dischargedOn ? toShamsi(a.dischargedOn) : '؟'}</bdi>
        </span>
        <span className="adm-meta">
          {los != null && <span>{los} d</span>}
          {a.outcome && <span className={`adm-out o-${a.outcome}`}>{OUTCOME_LABEL[a.outcome]}</span>}
        </span>
        <button type="button" className="adm-edit" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>
          {editing ? 'Close' : 'Edit'}
        </button>
      </div>
      {a.diagnosis && !editing && (
        <p className="adm-dx" dir="auto">
          {a.diagnosis}
        </p>
      )}
      {a.dischargedOn && !editing && (
        <div className="adm-log fa" dir="rtl">
          {logged ? (
            <span className="np-small">✓ در Case Log ثبت شده</span>
          ) : logOpen ? (
            <>
              <select value={logCategory} onChange={(e) => setLogCategory(e.target.value)} aria-label="Case log category" dir="ltr">
                {CASE_LOG_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button type="button" className="np-btn sm" onClick={() => void logCase()} disabled={logBusy}>
                {logBusy ? '…' : 'ثبت'}
              </button>
              <button type="button" className="np-btn ghost sm" onClick={() => setLogOpen(false)}>
                انصراف
              </button>
            </>
          ) : (
            <button type="button" className="np-btn ghost sm" onClick={() => setLogOpen(true)}>
              ＋ ثبت در Case Log
            </button>
          )}
          {logErr && <p className="form-error">{logErr}</p>}
        </div>
      )}
      {editing && (
        <div className="adm-form">
          <label>
            <span>
              Discharged <bdi className="fa">{discharged ? toShamsi(discharged) : ''}</bdi>
            </span>
            <input type="date" value={discharged} min={a.admittedOn} max={localIsoDate(new Date())} onChange={(e) => setDischarged(e.target.value)} />
          </label>
          <label>
            <span>Outcome</span>
            <select value={outcome} onChange={(e) => setOutcome(e.target.value as AdmissionOutcome | '')}>
              <option value="">—</option>
              {(Object.keys(OUTCOME_LABEL) as AdmissionOutcome[]).map((k) => (
                <option key={k} value={k}>
                  {OUTCOME_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className="wide">
            <span>Diagnosis</span>
            <input value={diagnosis} onChange={(e) => setDiagnosis(e.target.value)} dir="auto" />
          </label>
          {err && <p className="form-error">{err}</p>}
          <div className="adm-actions">
            <button type="button" className="adm-del" onClick={() => void remove()} disabled={busy}>
              Delete
            </button>
            <button type="button" className="np-btn sm" onClick={() => void save()} disabled={busy}>
              {busy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      )}
    </li>
  )
}

/**
 * The patient's hospital stays: the current one (from DOA, with its hospital
 * day) and earlier ones from the admission history, each with its length of
 * stay. Past stays can be corrected (discharge date, outcome, diagnosis).
 */
export function AdmissionsCard({ patient }: { patient: Patient }) {
  const [stays, setStays] = useState<Admission[] | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  const [loggedDates, setLoggedDates] = useState<Set<string>>(new Set())
  const today = localIsoDate(new Date())
  const currentIso = patient.careStatus === 'inpatient' ? admissionIso(patient.doa) : null

  useEffect(() => {
    let alive = true
    listAdmissions(patient.id)
      .then((r) => alive && setStays(r))
      .catch((e) => alive && setError(describeError(e)))
    listCaseLogDatesForPatient(patient.id)
      .then((d) => alive && setLoggedDates(new Set(d)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [patient.id, patient.doa, patient.careStatus])

  // the open stay is shown from DOA; drop a matching history row if one exists
  const past = (stays ?? []).filter((a) => a.admittedOn !== currentIso)
  if (stays === undefined && !error) return null
  if (!currentIso && past.length === 0 && stays !== null && !error) return null

  return (
    <section className="np-card np-fade adm-card" style={{ animationDelay: '.32s' }}>
      <h2>
        Admissions{' '}
        {past.length + (currentIso ? 1 : 0) > 1 && <span className="adm-count">{past.length + (currentIso ? 1 : 0)}</span>}
      </h2>
      {error && <p className="form-error">{error}</p>}
      <ul className="adm-list">
        {currentIso && (
          <li className="adm-row current">
            <div className="adm-main">
              <span className="adm-dates fa" dir="rtl">
                <bdi>{toShamsi(currentIso)}</bdi> ← <bdi>اکنون</bdi>
              </span>
              <span className="adm-meta">
                <span className="adm-out o-current">Current</span>
                {hospitalDay(currentIso, today) != null && <span>HD {hospitalDay(currentIso, today)}</span>}
              </span>
            </div>
          </li>
        )}
        {past.map((a) => (
          <StayRow
            key={a.id}
            a={a}
            fallbackDx={patient.diagnosis ?? null}
            logged={!!a.dischargedOn && loggedDates.has(a.dischargedOn)}
            onLogged={(d) => setLoggedDates((prev) => new Set(prev).add(d))}
            onChanged={(n) => setStays((s) => (s ?? []).map((x) => (x.id === n.id ? n : x)))}
            onDeleted={(id) => setStays((s) => (s ?? []).filter((x) => x.id !== id))}
          />
        ))}
      </ul>
      {stays === null && (
        <p className="np-small fa" dir="rtl">
          سابقه‌ی بستری‌ها بعد از اجرای به‌روزرسانی دیتابیس (admissions) ذخیره می‌شود.
        </p>
      )}
    </section>
  )
}
