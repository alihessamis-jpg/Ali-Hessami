import { motion } from 'framer-motion'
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
  const lineLen = Math.ceil(coords.slice(1).reduce((n, [x, y], i) => n + Math.hypot(x - coords[i][0], y - coords[i][1]), 0)) + 1
  const tone = series.trend ?? 'same'
  const title = series.points.map((p) => `${toShamsi(p.date)}: ${p.value}`).join('\n')
  return (
    <span className={`pl-cr ${tone}`} title={`Creatinine${series.unit ? ` (${series.unit})` : ''}\n${title}`} dir="ltr">
      {coords.length > 1 && (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
          <motion.polyline
            points={coords.map(([x, y]) => `${x},${y}`).join(' ')}
            fill="none"
            strokeWidth={1.8}
            strokeLinejoin="round"
            strokeLinecap="round"
            strokeDasharray={lineLen}
            initial={{ strokeDashoffset: lineLen }}
            animate={{ strokeDashoffset: 0 }}
            transition={{ duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
          />
          <motion.circle
            cx={lastXY[0]}
            cy={lastXY[1]}
            r={2.6}
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            transition={{ delay: 0.7, type: 'spring', stiffness: 500, damping: 20 }}
            style={{ originX: `${lastXY[0]}px`, originY: `${lastXY[1]}px` }}
          />
        </svg>
      )}
      <span className="pl-cr-val">
        Cr <b>{last.value}</b>
        {series.trend && series.trend !== 'same' && <i>{MARK[series.trend]}</i>}
      </span>
    </span>
  )
}
