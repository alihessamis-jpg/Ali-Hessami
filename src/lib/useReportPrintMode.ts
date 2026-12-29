import { useEffect } from 'react'

/** While mounted, `html.report-open` lets the print stylesheet show only the report. */
export function useReportPrintMode() {
  useEffect(() => {
    document.documentElement.classList.add('report-open')
    return () => document.documentElement.classList.remove('report-open')
  }, [])
}
