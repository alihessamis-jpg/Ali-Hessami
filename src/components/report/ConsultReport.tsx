// A consult shown as a report: header, summary box, the case sections as
// headings and bullets, trends from the linked chart (if any), then my
// opinion, the attending's opinion and the outcome.

import { useMemo } from 'react'
import { buildTrends, parseInlineSeries, takeSection } from '../../lib/clinicalReport'
import { isolateLatinRuns } from '../../lib/bidiText'
import { toShamsi } from '../../lib/shamsi'
import { useReportPrintMode } from '../../lib/useReportPrintMode'
import type { AttendingConsultDraft, LabEntry } from '../../types/domain'
import {
  Facts,
  InlineCharts,
  LabTables,
  PrintBar,
  ReportSection,
  SummaryBox,
  TextBlocks,
  TrendGrid,
  TrendSummaryTable,
} from './ReportKit'

const SETTING_FA: Record<string, string> = { inpatient: 'بستری', outpatient: 'سرپایی' }

export function ConsultReport({
  consult: c,
  linkedLabs,
  onEdit,
}: {
  consult: AttendingConsultDraft
  linkedLabs: LabEntry[]
  onEdit: () => void
}) {
  useReportPrintMode()
  const trends = useMemo(() => buildTrends(linkedLabs), [linkedLabs])
  const inline = useMemo(
    () => parseInlineSeries([c.labsSummary, c.historySummary, c.examSummary].filter(Boolean).join('\n')),
    [c.labsSummary, c.historySummary, c.examSummary],
  )
  const has = (v: string | null | undefined) => !!v?.trim()

  // The consult fields are written in the report's order; pull out the blocks
  // that get their own place: «جمع‌بندی در یک نگاه» at the top of my
  // assessment, and an imaging block at the end of the labs (or history).
  const parts = useMemo(() => {
    const lead = takeSection(c.yourAssessment, /^جمع[‌ ]?بندی( در یک نگاه)?$/, true)
    const IMG = /^(تصویربرداری|سونوگرافی[‌ ]?ها|سونوگرافی)/
    const fromLabs = takeSection(c.labsSummary, IMG, false)
    const fromHistory = fromLabs.section ? { section: null, rest: c.historySummary ?? '' } : takeSection(c.historySummary, IMG, false)
    return {
      summary: lead.section,
      assessment: lead.rest,
      labs: fromLabs.rest,
      history: fromHistory.rest,
      imaging: fromLabs.section ?? fromHistory.section,
    }
  }, [c.yourAssessment, c.labsSummary, c.historySummary])

  let n = 0
  return (
    <div className="rp" dir="rtl">
      <PrintBar>
        <button type="button" className="np-btn sm ghost" onClick={onEdit}>
          ویرایش
        </button>
      </PrintBar>
      <header className="rp-head">
        <h1>گزارش مشاوره نفرولوژی — {c.patientName || 'بیمار'}</h1>
        <div className="rp-sub">
          {isolateLatinRuns(
            [
              c.patientAge,
              c.patientSex,
              c.ward,
              c.setting ? SETTING_FA[c.setting] ?? c.setting : null,
              c.fileNo ? `پرونده ${c.fileNo}` : null,
              `مشاوره ${toShamsi(c.consultDate)}`,
            ]
              .filter(Boolean)
              .join(' · '),
          )}
        </div>
        <Facts
          items={[
            ['شکایت اصلی', c.chiefComplaint],
            ['سؤال تیم', c.consultQuestion],
          ]}
        />
      </header>

      {parts.summary && (
        <SummaryBox title="جمع‌بندی در یک نگاه">
          <TextBlocks text={parts.summary} />
        </SummaryBox>
      )}

      {(has(parts.history) || has(c.examSummary)) && (
        <ReportSection n={++n} title="شرح حال و سیر بیماری">
          <TextBlocks text={parts.history} />
          {has(c.examSummary) && (
            <>
              <h3>معاینه</h3>
              <TextBlocks text={c.examSummary} />
            </>
          )}
        </ReportSection>
      )}

      {(has(parts.labs) || inline.length > 0 || linkedLabs.length > 0) && (
        <ReportSection n={++n} title="سیر آزمایش‌ها">
          {inline.length > 0 && <InlineCharts series={inline} />}
          <TextBlocks text={parts.labs} />
          {linkedLabs.length > 0 && (
            <>
              <h3>روند از پرونده بیمار</h3>
              <TrendGrid series={trends} />
              <TrendSummaryTable series={trends} />
              <LabTables entries={linkedLabs} />
            </>
          )}
        </ReportSection>
      )}

      {has(parts.imaging) && (
        <ReportSection n={++n} title="تصویربرداری">
          <TextBlocks text={parts.imaging} />
        </ReportSection>
      )}

      {has(parts.assessment) && (
        <ReportSection n={++n} title="تحلیل">
          <TextBlocks text={parts.assessment} />
        </ReportSection>
      )}

      {has(c.yourPlan) && (
        <ReportSection n={++n} title="پلن پیشنهادی">
          <TextBlocks text={c.yourPlan} />
        </ReportSection>
      )}

      {(has(c.attendingApproach) || has(c.attendingPlan) || has(c.attendingName)) && (
        <ReportSection n={++n} title={`نظر استاد${c.attendingName ? ` — ${c.attendingName}` : ''}`}>
          <TextBlocks text={c.attendingApproach} />
          {has(c.attendingPlan) && (
            <>
              <h3>پلن استاد</h3>
              <TextBlocks text={c.attendingPlan} />
            </>
          )}
        </ReportSection>
      )}
      {has(c.diagnosisFinal) && (
        <ReportSection n={++n} title="نتیجه‌گیری">
          <SummaryBox tone="ok" title="تشخیص نهایی">
            <TextBlocks text={c.diagnosisFinal} />
          </SummaryBox>
        </ReportSection>
      )}
      {has(c.notes) && (
        <div className="rp-foot">
          <TextBlocks text={c.notes} />
        </div>
      )}
    </div>
  )
}
