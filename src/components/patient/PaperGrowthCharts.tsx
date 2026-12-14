import { useState } from 'react'
import type { Sex } from '../../lib/growth'

// The clinic's printed CDC 2000 growth sheets (photographed), so the paper
// chart is one tap away next to the app's own curves. Tap a page to see it
// full screen; tap the page to zoom in (and scroll), tap again to fit.

const SHEETS: { sex: Sex; src: string; title: string }[] = [
  { sex: 'M', src: '/growth-charts/boys-0-36m.webp', title: 'پسر · تولد تا ۳۶ ماه (قد، وزن، دور سر، وزن برای قد)' },
  { sex: 'M', src: '/growth-charts/boys-2-20y.webp', title: 'پسر · ۲ تا ۲۰ سال (قد و وزن)' },
  { sex: 'F', src: '/growth-charts/girls-0-36m.webp', title: 'دختر · تولد تا ۳۶ ماه (قد، وزن، دور سر، وزن برای قد)' },
  { sex: 'F', src: '/growth-charts/girls-2-20y.webp', title: 'دختر · ۲ تا ۲۰ سال (قد و وزن)' },
]

export function PaperGrowthCharts({ sex }: { sex: Sex | null }) {
  const [open, setOpen] = useState<(typeof SHEETS)[number] | null>(null)
  const [zoomed, setZoomed] = useState(false)
  // The patient's own sex first.
  const sheets = sex ? [...SHEETS.filter((s) => s.sex === sex), ...SHEETS.filter((s) => s.sex !== sex)] : SHEETS
  return (
    <div className="dash-card paper-charts" dir="rtl">
      <div className="dash-card-header">
        <h2 className="dash-card-title">چارت‌های کاغذی مرکز (CDC 2000)</h2>
      </div>
      <div className="paper-charts-grid">
        {sheets.map((s) => (
          <button key={s.src} type="button" className={`paper-chart ${s.sex === 'F' ? 'girl' : 'boy'}`} onClick={() => {
              setZoomed(false)
              setOpen(s)
            }}>
            <img src={s.src} alt={s.title} loading="lazy" />
            <span>{s.title}</span>
          </button>
        ))}
      </div>
      {open && (
        <div className="paper-chart-viewer" role="dialog" aria-label={open.title} onClick={() => setOpen(null)}>
          <div className="pcv-bar" onClick={(e) => e.stopPropagation()}>
            <span>{open.title}</span>
            <button type="button" onClick={() => setOpen(null)} aria-label="بستن">
              ✕
            </button>
          </div>
          <div className="pcv-scroll" onClick={(e) => e.stopPropagation()}>
            <img
              src={open.src}
              alt={open.title}
              className={zoomed ? 'zoomed' : ''}
              onClick={() => setZoomed((z) => !z)}
            />
          </div>
          <p className="pcv-hint">برای بزرگ‌نمایی روی چارت بزنید، دوباره بزنید تا کوچک شود.</p>
        </div>
      )}
    </div>
  )
}
