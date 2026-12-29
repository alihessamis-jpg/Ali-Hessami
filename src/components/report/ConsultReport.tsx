// A consult shown as a report: header, summary box, the case sections as
// headings and bullets, trends from the linked chart (if any), then my
// opinion, the attending's opinion and the outcome.

import { useMemo } from 'react'
import { buildTrends, parseInlineSeries } from '../../lib/clinicalReport'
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
  let n = 0
  return (
    <div className="rp" dir="rtl">
      <PrintBar>
        <button type="button" className="np-btn sm ghost" onClick={onEdit}>
          ویرایش
        </button>
      </PrintBar>
      <header className="rp-head">
        <h1>مشاوره — {c.patientName || 'بیمار'}</h1>
        <div className="rp-sub">
          {isolateLatinRuns([c.patientAge, c.patientSex, c.ward, c.setting ? SETTING_FA[c.setting] ?? c.setting : null, c.fileNo ? `پرونده ${c.fileNo}` : null, toShamsi(c.consultDate)]
            .filter(Boolean)
            .join(' · '))}
        </div>
      </header>

      {(has(c.chiefComplaint) || has(c.consultQuestion)) && (
        <SummaryBox tone="info" title="شکایت و سؤال مشاوره">
          <Facts
            items={[
              ['شکایت اصلی', c.chiefComplaint],
              ['سؤال تیم', c.consultQuestion],
            ]}
          />
        </SummaryBox>
      )}

      {has(c.historySummary) && (
        <ReportSection n={++n} title="شرح حال و سیر بیماری">
          <TextBlocks text={c.historySummary} />
        </ReportSection>
      )}
      {has(c.examSummary) && (
        <ReportSection n={++n} title="معاینه">
          <TextBlocks text={c.examSummary} />
        </ReportSection>
      )}
      {has(c.labsSummary) && (
        <ReportSection n={++n} title="سیر آزمایش‌ها و تصویربرداری">
          {inline.length > 0 && (
            <>
              <h3>روند زمانی (از متن مشاوره)</h3>
              <InlineCharts series={inline} />
            </>
          )}
          <TextBlocks text={c.labsSummary} />
        </ReportSection>
      )}
      {linkedLabs.length > 0 && (
        <ReportSection n={++n} title="روند زمانی (از پرونده بیمار)">
          <TrendGrid series={trends} />
          <TrendSummaryTable series={trends} />
          <LabTables entries={linkedLabs} />
        </ReportSection>
      )}
      {(has(c.yourAssessment) || has(c.yourPlan)) && (
        <ReportSection n={++n} title="تحلیل و تشخیص افتراقی (نظر من)">
          <TextBlocks text={c.yourAssessment} />
          {has(c.yourPlan) && (
            <SummaryBox tone="ok" title="پلن">
              <TextBlocks text={c.yourPlan} />
            </SummaryBox>
          )}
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
      {(has(c.diagnosisFinal) || has(c.notes)) && (
        <ReportSection n={++n} title="نتیجه‌گیری">
          {has(c.diagnosisFinal) && (
            <SummaryBox tone="ok" title="تشخیص نهایی">
              <TextBlocks text={c.diagnosisFinal} />
            </SummaryBox>
          )}
          <TextBlocks text={c.notes} />
        </ReportSection>
      )}
    </div>
  )
}
