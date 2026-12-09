import { sparklineCoords, type CrSeries } from '../../lib/crTrend'
import { toShamsi } from '../../lib/shamsi'

const W = 44
const H = 22
const MARK = { up: '↑', down: '↓', same: '→' } as const

/** Tiny Cr trend for a patient row: last few results, latest value and direction. */
export function CrSparkline({ series }: { series: CrSeries }) {
  const values = series.points.map((p) => p.value)
  const coords = sparklineCoords(values, W, H, 3)
  const last = series.points[series.points.length - 1]
  const lastXY = coords[coords.length - 1]
  const tone = series.trend ?? 'same'
  const title = series.points.map((p) => `${toShamsi(p.date)}: ${p.value}`).join('\n')
  return (
    <span className={`pl-cr ${tone}`} title={`Creatinine${series.unit ? ` (${series.unit})` : ''}\n${title}`} dir="ltr">
      {coords.length > 1 && (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <polyline points={coords.map(([x, y]) => `${x},${y}`).join(' ')} fill="none" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={lastXY[0]} cy={lastXY[1]} r={2.6} />
        </svg>
      )}
      <span className="pl-cr-val">
        Cr <b>{last.value}</b>
        {series.trend && series.trend !== 'same' && <i>{MARK[series.trend]}</i>}
      </span>
    </span>
  )
}
