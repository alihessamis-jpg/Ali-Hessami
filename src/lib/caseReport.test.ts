import { describe, expect, it } from 'vitest'
import { CASE_REPORT_DESIGN, caseReportDraft } from './caseReport'

describe('caseReportDraft', () => {
  it('builds the shell from the chart only', () => {
    const d = caseReportDraft({ diagnosis: 'Crescentic IgA nephropathy', underlyingDisease: 'Cystic fibrosis' }, '2026-12-22')
    expect(d.name).toBe('Case report: Cystic fibrosis + Crescentic IgA nephropathy')
    expect(d.studyDesign).toBe(CASE_REPORT_DESIGN)
    expect(d.overview).toContain('Cystic fibrosis')
    expect(d.progress?.split('\n')[0]).toMatch(/^☐ Title/)
  })
  it('uses a given title and copes with an empty chart', () => {
    expect(caseReportDraft({}, '2026-12-22', 'My title').name).toBe('My title')
    expect(caseReportDraft({}, '2026-12-22').overview).toBeNull()
  })
})
