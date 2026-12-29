// «گزارش»: the whole chart as one report in the layout of the printed case
// reports — summary box, history, exam, time trends, lab tables, imaging,
// medications, follow-ups and the teaching analysis at the end. Read-only;
// «چاپ / PDF» prints just this report.

import { useEffect, useMemo, useState } from 'react'
import { listImagingEntries } from '../../lib/api/imaging'
import { listMedications } from '../../lib/api/medications'
import { listFollowUpItems } from '../../lib/api/followUps'
import { admissionIso } from '../../lib/admissionDate'
import { localIsoDate } from '../../lib/dailyVerse'
import { buildTrends } from '../../lib/clinicalReport'
import { formatAge } from '../../lib/patientAge'
import { toPersianDigits, toShamsi } from '../../lib/shamsi'
import { useReportPrintMode } from '../../lib/useReportPrintMode'
import type { FollowUpItem, ImagingEntry, LabEntry, Medication, Patient } from '../../types/domain'
import { MarkdownSection } from '../MarkdownSection'
import {
  Bidi,
  Facts,
  LabTables,
  Ltr,
  PrintBar,
  ReportSection,
  SummaryBox,
  TextBlocks,
  TrendGrid,
  TrendSummaryTable,
} from '../report/ReportKit'

const STATUS_FA: Record<string, string> = {
  inpatient: 'بستری',
  outpatient: 'سرپایی',
  discharged: 'ترخیص‌شده',
  expired: 'فوت‌شده',
}

const EXAM_FIELDS: Array<[keyof Patient, string]> = [
  ['exGeneral', 'وضعیت عمومی'],
  ['exHydration', 'هیدراسیون'],
  ['exHeent', 'سر و گردن'],
  ['exCVS', 'قلب'],
  ['exResp', 'ریه'],
  ['exAbd', 'شکم'],
  ['exGU', 'ادراری‌تناسلی'],
  ['exExtrem', 'اندام‌ها'],
  ['exEdema', 'ادم'],
  ['exSkin', 'پوست'],
  ['exNeuro', 'عصبی'],
]

function sexFa(s: string | null | undefined): string | null {
  if (!s) return null
  if (/^m/i.test(s)) return 'پسر'
  if (/^f/i.test(s)) return 'دختر'
  return s
}

function dateFa(iso: string | null | undefined): string {
  return iso ? toShamsi(iso) : '—'
}

export function ReportTab({ patientId, patient: p, labEntries }: { patientId: string; patient: Patient; labEntries: LabEntry[] }) {
  useReportPrintMode()
  const [imaging, setImaging] = useState<ImagingEntry[]>([])
  const [meds, setMeds] = useState<Medication[]>([])
  const [followUps, setFollowUps] = useState<FollowUpItem[]>([])

  useEffect(() => {
    let alive = true
    void Promise.all([
      listImagingEntries(patientId).catch(() => []),
      listMedications(patientId).catch(() => []),
      listFollowUpItems(patientId).catch(() => []),
    ]).then(([im, md, fu]) => {
      if (!alive) return
      setImaging(im)
      setMeds(md)
      setFollowUps(fu)
    })
    return () => {
      alive = false
    }
  }, [patientId])

  const trends = useMemo(() => buildTrends(labEntries), [labEntries])
  const doa = admissionIso(p.doa)
  const activeMeds = meds.filter((m) => m.active)
  const stoppedMeds = meds.filter((m) => !m.active)
  const pending = followUps.filter((f) => !f.resolved)
  const resolved = followUps.filter((f) => f.resolved)
  const exam = EXAM_FIELDS.filter(([k]) => String(p[k] ?? '').trim())
  const sortedImaging = [...imaging].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
  let n = 0

  return (
    <div className="rp" dir="rtl">
      <PrintBar />
      <header className="rp-head">
        <h1>{p.name}</h1>
        <div className="rp-sub">
          {[
            sexFa(p.sex),
            p.age != null ? formatAge(p.age) : null,
            p.weight ? `${toPersianDigits(p.weight)} kg` : null,
            p.height ? `${toPersianDigits(p.height)} cm` : null,
            STATUS_FA[p.careStatus] ?? p.careStatus,
            doa ? `بستری از ${toShamsi(doa)}` : null,
            p.bed ? `تخت ${toPersianDigits(p.bed)}` : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </div>
        {p.diagnosis && (
          <p className="rp-dx">
            <b>تشخیص:</b> <Bidi text={p.diagnosis} />
          </p>
        )}
      </header>

      {p.keyPoints?.trim() && (
        <SummaryBox tone="info" title="جمع‌بندی در یک نگاه">
          <TextBlocks text={p.keyPoints} />
        </SummaryBox>
      )}

      <ReportSection n={++n} title="شرح حال و سیر بیماری">
        <Facts
          items={[
            ['شکایت اصلی', p.chiefComplaint],
            ['بیماری زمینه‌ای', p.underlyingDisease],
            ['Baseline Cr', p.baselineCr != null ? <Ltr>{p.baselineCr} mg/dL</Ltr> : null],
            ['وضعیت دیالیز', p.dialysisStatus ? [p.dialysisStatus, p.dialysisModality].filter(Boolean).join(' · ') : null],
            ['پیوند', p.transplantStatus],
          ]}
        />
        <TextBlocks text={p.hpi} empty="شرح حال ثبت نشده است." />
        {(p.pmh || p.familyHx || p.medHx || p.allergyHx) && (
          <>
            <h3>سوابق</h3>
            <Facts
              items={[
                ['سابقه پزشکی', p.pmh],
                ['سابقه خانوادگی', p.familyHx],
                ['سابقه دارویی', p.medHx],
                ['حساسیت', p.allergyHx],
                ['سابقه دیالیز', p.dialysisHx],
                ['سابقه پیوند', p.transplantHx],
              ]}
            />
          </>
        )}
      </ReportSection>

      {(p.vsBP || p.vsHR || p.vsRR || p.vsTemp || p.vsSpo2 || exam.length > 0) && (
        <ReportSection n={++n} title="معاینه">
          <Facts
            items={[
              ['BP', p.vsBP ? <Ltr>{p.vsBP}</Ltr> : null],
              ['PR', p.vsHR ? <Ltr>{p.vsHR}</Ltr> : null],
              ['RR', p.vsRR ? <Ltr>{p.vsRR}</Ltr> : null],
              ['T', p.vsTemp ? <Ltr>{p.vsTemp}</Ltr> : null],
              ['SpO2', p.vsSpo2 ? <Ltr>{p.vsSpo2}%</Ltr> : null],
            ]}
          />
          {exam.length > 0 && <Facts items={exam.map(([k, label]) => [label, String(p[k])])} />}
        </ReportSection>
      )}

      <ReportSection n={++n} title="روند زمانی">
        <TrendGrid series={trends} />
        <TrendSummaryTable series={trends} />
      </ReportSection>

      <ReportSection n={++n} title="سیر آزمایش‌ها">
        <LabTables entries={labEntries} />
      </ReportSection>

      {sortedImaging.length > 0 && (
        <ReportSection n={++n} title="تصویربرداری و پروسیجرها">
          <ul className="rp-items">
            {sortedImaging.map((im) => (
              <li key={im.id}>
                <div className="rp-item-h">
                  <b><Bidi text={im.category || 'تصویربرداری'} /></b>
                  <span>{dateFa(im.date)}</span>
                </div>
                {im.impression && (
                  <p className="rp-imp">
                    <b>Impression:</b> <Bidi text={im.impression} />
                  </p>
                )}
                {im.report && <TextBlocks text={im.report} />}
                {im.notes && <TextBlocks text={im.notes} />}
              </li>
            ))}
          </ul>
        </ReportSection>
      )}

      {meds.length > 0 && (
        <ReportSection n={++n} title="داروها">
          {activeMeds.length > 0 && (
            <table className="rp-table">
              <thead>
                <tr>
                  <th className="l">دارو</th>
                  <th>دوز</th>
                  <th>راه</th>
                  <th>تواتر</th>
                  <th className="l">توضیح</th>
                </tr>
              </thead>
              <tbody>
                {activeMeds.map((m) => (
                  <tr key={m.id}>
                    <td className="l"><Ltr>{m.name}</Ltr></td>
                    <td><Bidi text={m.dose ?? '—'} /></td>
                    <td>{m.route ?? '—'}</td>
                    <td>{m.freq ?? '—'}</td>
                    <td className="l"><Bidi text={[m.indication, m.notes].filter(Boolean).join(' · ') || '—'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {stoppedMeds.length > 0 && (
            <p className="rp-muted">
              <b>قطع‌شده:</b> <Bidi text={stoppedMeds.map((m) => [m.name, m.dose, m.freq].filter(Boolean).join(' ')).join(' · ')} />
            </p>
          )}
        </ReportSection>
      )}

      {followUps.length > 0 && (
        <ReportSection n={++n} title="پیگیری‌ها">
          {pending.length > 0 && (
            <>
              <h3>در انتظار</h3>
              <ul>
                {pending.map((f) => (
                  <li key={f.id}>
                    <Bidi text={f.description} /> <small className="rp-muted">({dateFa(f.orderedDate)})</small>
                  </li>
                ))}
              </ul>
            </>
          )}
          {resolved.length > 0 && (
            <>
              <h3>انجام‌شده</h3>
              <ul className="rp-done">
                {resolved.map((f) => (
                  <li key={f.id}>
                    <Bidi text={f.description + (f.notes ? ` — ${f.notes}` : '')} />
                  </li>
                ))}
              </ul>
            </>
          )}
        </ReportSection>
      )}

      {p.teachingSummary?.trim() && (
        <ReportSection n={++n} title="تحلیل و نتیجه‌گیری">
          <div className="rp-md">
            <MarkdownSection text={p.teachingSummary} sectionKey={`report-${patientId}`} />
          </div>
        </ReportSection>
      )}

      <p className="rp-foot">
        گزارش خودکار از پرونده Nephron · {toShamsi(localIsoDate(new Date()))}. تحلیل‌ها برای کمک به تصمیم بالینی است و جایگزین قضاوت پزشک معالج نیست.
      </p>
    </div>
  )
}
