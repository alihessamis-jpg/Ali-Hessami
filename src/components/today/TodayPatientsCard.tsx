import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAkiAlerts, listAnuriaAlerts, listObstructiveUropathyWatches, listRecentAbnormalLabs } from '../../lib/api/dashboard'
import { listActiveReminders } from '../../lib/api/reminders'
import { listActivePatientIds } from '../../lib/api/patients'
import { localIsoDate } from '../../lib/dailyVerse'
import { buildClinicalItems, groupByPatient, type PatientToday } from '../../lib/todayClinical'
import { toPersianDigits } from '../../lib/shamsi'
import { describeError } from '../../lib/debugError'
import { PatientsIcon } from '../icons'

/**
 * «بیماران امروز» on the Today page: active (inpatient/outpatient) patients
 * with something due today — the same alerts the Dashboard shows, grouped
 * per patient, most urgent first. Loads on its own so a failure here never
 * blanks the study queue below it.
 */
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
            {toPersianDigits(rows.length)} بیمار{critical ? ` · ${toPersianDigits(critical)} فوری` : ''}
          </span>
        )}
      </div>

      {error && <p className="np-small np-fa">بیماران بارگذاری نشدند — {error}</p>}
      {!rows && !error && <p className="np-small np-fa">در حال بارگذاری…</p>}
      {rows && rows.length === 0 && <p className="tdp-empty np-fa">✓ امروز بیماری کار عقب‌افتاده یا هشدار ندارد.</p>}

      {rows?.map((p) => (
        <Link key={p.patientId} to={`/patients/${p.patientId}`} className={`tdp-row ${p.severity}`}>
          <span className="tdp-dot" aria-hidden="true" />
          <span className="tdp-body">
            <b className="np-fa">{p.patientName}</b>
            <span className="tdp-items">
              {p.items.map((it) => (
                <span key={it.id} className={`tdp-item ${it.severity}`} dir="rtl">
                  <bdi dir="rtl">{it.label}</bdi>
                  {it.detail && (
                    <>
                      {' · '}
                      <bdi className="tdp-detail">{it.detail}</bdi>
                    </>
                  )}
                </span>
              ))}
            </span>
          </span>
          <span className="tdp-go" aria-hidden="true">
            ‹
          </span>
        </Link>
      ))}

      <Link to="/patients" className="td-outline np-fa">
        همهٔ بیماران
      </Link>
    </div>
  )
}
