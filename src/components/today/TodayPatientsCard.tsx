import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAkiAlerts, listAnuriaAlerts, listObstructiveUropathyWatches, listRecentAbnormalLabs } from '../../lib/api/dashboard'
import { listActiveReminders } from '../../lib/api/reminders'
import { listActivePatientIds } from '../../lib/api/patients'
import { localIsoDate } from '../../lib/dailyVerse'
import { buildClinicalItems, groupByPatient, splitItems, type PatientToday } from '../../lib/todayClinical'
import { toPersianDigits, toShamsi } from '../../lib/shamsi'
import { describeError } from '../../lib/debugError'
import { PatientsIcon } from '../icons'

/**
 * «بیماران امروز» on the Today page: active (inpatient/outpatient) patients
 * with something due today — the same alerts the Dashboard shows, grouped
 * per patient, most urgent first. Loads on its own so a failure here never
 * blanks the study queue below it.
 */
const COLLAPSED_COUNT = 4
const ALERT_CHIPS = 3

/**
 * One compact row per patient: name, a few alert chips (reminders, AKI, …)
 * and the abnormal labs as a single line of test names. The values are one
 * tap away («جزئیات») so a patient with many results no longer fills the page.
 */
function PatientRow({ p }: { p: PatientToday }) {
  const [open, setOpen] = useState(false)
  const { alerts, labs } = splitItems(p.items)
  const shownAlerts = open ? alerts : alerts.slice(0, ALERT_CHIPS)
  const hiddenAlerts = alerts.length - shownAlerts.length
  const hasDetails = labs.length > 0 || alerts.some((a) => a.detail) || hiddenAlerts > 0
  return (
    <div className={`tdp-row ${p.severity}`}>
      <span className="tdp-dot" aria-hidden="true" />
      <div className="tdp-body">
        <div className="tdp-top">
          <Link to={`/patients/${p.patientId}`} className="tdp-name np-fa">
            {p.patientName}
          </Link>
          {hasDetails && (
            <button type="button" className="tdp-toggle np-fa" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
              {open ? 'بستن ▴' : 'جزئیات ▾'}
            </button>
          )}
        </div>

        {shownAlerts.length > 0 && (
          <div className="tdp-items">
            {shownAlerts.map((it) => (
              <span key={it.id} className={`tdp-item ${it.severity}`} dir="rtl">
                <bdi dir="rtl">{it.label}</bdi>
                {open && it.detail && (
                  <>
                    {' · '}
                    <bdi className="tdp-detail">{it.detail}</bdi>
                  </>
                )}
              </span>
            ))}
            {hiddenAlerts > 0 && <span className="tdp-item more">+{toPersianDigits(hiddenAlerts)}</span>}
          </div>
        )}

        {labs.length > 0 && !open && (
          <p className="tdp-labs" dir="ltr">
            <b>Abnormal labs ({labs.length}):</b> {labs.map((l) => l.test).join(' · ')}
          </p>
        )}

        {labs.length > 0 && open && (
          <table className="tdp-labtable" dir="ltr">
            <tbody>
              {labs.map((l) => (
                <tr key={l.id}>
                  <th>{l.test}</th>
                  <td dir="auto">{l.detail ?? '—'}</td>
                  <td className="fa">{l.date ? toShamsi(l.date) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

export function TodayPatientsCard() {
  const [rows, setRows] = useState<PatientToday[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const now = new Date()
    const today = localIsoDate(now)
    const tomorrow = localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
    Promise.all([
      listActiveReminders(),
      listRecentAbnormalLabs(),
      listAkiAlerts(),
      listAnuriaAlerts().catch(() => []),
      listObstructiveUropathyWatches(),
      listActivePatientIds(),
    ])
      .then(([reminders, labs, aki, anuria, uropathy, active]) => {
        if (!alive) return
        const on = <T extends { patientId: string }>(xs: T[]) => xs.filter((x) => active.has(x.patientId))
        setRows(groupByPatient(buildClinicalItems({ reminders: on(reminders), labs: on(labs), aki: on(aki), anuria: on(anuria), uropathy: on(uropathy) }, today, tomorrow)))
      })
      .catch((e) => alive && setError(describeError(e)))
    return () => {
      alive = false
    }
  }, [])

  const critical = rows?.filter((r) => r.severity === 'critical').length ?? 0
  const [showAll, setShowAll] = useState(false)
  const visible = rows ? (showAll ? rows : rows.slice(0, COLLAPSED_COUNT)) : []

  return (
    <div className="np-card np-fade tdp-card" dir="rtl" style={{ animationDelay: '0.04s' }}>
      <div className="np-head">
        <div className="np-head-l">
          <span className="np-ic tdp-ic">
            <PatientsIcon />
          </span>
          <h2 className="np-fa">بیماران امروز</h2>
        </div>
        {rows && rows.length > 0 && (
          <span className={critical ? 'np-pill tdp-pill critical' : 'np-pill tdp-pill'}>
            {toPersianDigits(rows.length)} بیمار{critical ? `، ${toPersianDigits(critical)} فوری` : ''}
          </span>
        )}
      </div>

      {error && <p className="np-small np-fa">بیماران بارگذاری نشدند — {error}</p>}
      {!rows && !error && <p className="np-small np-fa">در حال بارگذاری…</p>}
      {rows && rows.length === 0 && <p className="tdp-empty np-fa">✓ امروز بیماری کار عقب‌افتاده یا هشدار ندارد.</p>}

      {visible.map((p) => (
        <PatientRow key={p.patientId} p={p} />
      ))}

      {rows && rows.length > COLLAPSED_COUNT && (
        <button type="button" className="tdp-more np-fa" onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'نمایش کمتر' : `${toPersianDigits(rows.length - COLLAPSED_COUNT)} بیمار دیگر`}
        </button>
      )}

      <Link to="/patients" className="td-outline np-fa">
        همهٔ بیماران
      </Link>
    </div>
  )
}
