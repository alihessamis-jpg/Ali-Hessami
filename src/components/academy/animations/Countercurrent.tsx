import { AnimatePresence, motion } from 'framer-motion'
import { useState, type CSSProperties } from 'react'
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion'
import { isolateLatinRuns } from '../../../lib/bidiText'
import { CountUp, EASE_OUT } from '../../motion/primitives'

// Countercurrent multiplier: water leaves the descending limb, NaCl leaves
// the water-tight ascending limb, and ADH decides whether the collecting duct
// lets water follow the medullary gradient. Values are the usual teaching
// approximations in mOsm/kg.

const LOOP = 'M110 50 L110 430 C110 462 160 462 160 430 L160 50 C160 26 260 26 260 50 L260 480'

interface Badge {
  x: number
  y: number
  v: string
}

const LOOP_BADGES: Badge[] = [
  { x: 110, y: 90, v: '300' },
  { x: 110, y: 220, v: '600' },
  { x: 110, y: 340, v: '900' },
  { x: 135, y: 470, v: '1200' },
  { x: 160, y: 300, v: '↓' },
  { x: 160, y: 80, v: '100' },
]

const CD_BADGES: Record<'on' | 'off', Badge[]> = {
  on: [
    { x: 260, y: 90, v: '300' },
    { x: 260, y: 300, v: '900' },
    { x: 260, y: 440, v: '1200' },
  ],
  off: [
    { x: 260, y: 90, v: '100' },
    { x: 260, y: 300, v: '~80' },
    { x: 260, y: 440, v: '~50' },
  ],
}

function Arrow({ x, y, dir, color, show, delay, reduced }: { x: number; y: number; dir: 1 | -1; color: string; show: boolean; delay: number; reduced: boolean }) {
  const d = `M${x} ${y} l${dir * 22} 0 m${-dir * 6} -5 l${dir * 6} 5 l${-dir * 6} 5`
  return (
    <AnimatePresence>
      {show && (
        <motion.path
          d={d}
          stroke={color}
          strokeWidth="2.5"
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ opacity: 0, x: 0 }}
          animate={reduced ? { opacity: 1 } : { opacity: [0, 1, 0], x: [0, dir * 8, dir * 14] }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0.2 } : { duration: 1.6, repeat: Infinity, delay, ease: 'easeOut' }}
        />
      )}
    </AnimatePresence>
  )
}

export function Countercurrent() {
  const reduced = usePrefersReducedMotion()
  const [adh, setAdh] = useState(true)
  const key = adh ? 'on' : 'off'

  return (
    <div className="acc" dir="rtl">
      <div className="acc-top">
        <button type="button" className={`acc-adh${adh ? ' on' : ''}`} onClick={() => setAdh((v) => !v)} aria-pressed={adh}>
          <span className="acc-knob" />
          <span className="np-fa">ADH {adh ? 'روشن' : 'خاموش'}</span>
        </button>
        <div className="acc-urine np-fa">
          <span className="np-small">اسمولالیته ادرار</span>
          <b dir="ltr">
            {adh ? '≈ ' : '≈ '}
            <CountUp value={adh ? 1200 : 60} duration={1} /> <small>mOsm/kg</small>
          </b>
        </div>
      </div>

      <div className="acc-stage" dir="ltr">
        <svg viewBox="0 0 360 500" role="img" aria-label="Countercurrent multiplication">
          <defs>
            <linearGradient id="acc-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#F5F8FD" />
              <stop offset="0.24" stopColor="#F5F8FD" />
              <stop offset="1" stopColor="#F6D9B4" />
            </linearGradient>
          </defs>
          <rect width="360" height="500" rx="18" fill="url(#acc-grad)" />
          {[
            [120, '300'],
            [220, '600'],
            [330, '900'],
            [460, '1200'],
          ].map(([y, v]) => (
            <g key={v as string}>
              <line x1="300" x2="350" y1={y as number} y2={y as number} stroke="#D9C6AE" strokeDasharray="3 4" />
              <text x="348" y={(y as number) - 5} textAnchor="end" className="acc-scale">
                {v}
              </text>
            </g>
          ))}
          <text x="348" y="24" textAnchor="end" className="acc-scale">
            interstitium
          </text>

          {/* tubules */}
          <path d="M110 50 L110 430 C110 462 160 462 160 430 L160 300" stroke="#0F8B8D" strokeWidth="12" fill="none" strokeLinecap="round" opacity="0.8" />
          <path d="M160 300 L160 50" stroke="#7A3FD0" strokeWidth="18" fill="none" strokeLinecap="round" opacity="0.85" />
          <path d="M160 50 C160 26 260 26 260 50" stroke="#E0A030" strokeWidth="12" fill="none" strokeLinecap="round" opacity="0.85" />
          <motion.path d="M260 50 L260 480" stroke="#0B8A5F" fill="none" strokeLinecap="round" initial={false} animate={{ strokeWidth: adh ? 14 : 18, opacity: 0.85 }} />

          {/* fluid packets */}
          {!reduced &&
            [0, 1, 2, 3, 4].map((i) => (
              <motion.circle
                key={i}
                r="4"
                fill="#fff"
                stroke="#10233D"
                strokeWidth="1"
                style={{ offsetPath: `path('${LOOP}')`, offsetRotate: '0deg' } as CSSProperties}
                initial={{ offsetDistance: '0%' }}
                animate={{ offsetDistance: '100%' }}
                transition={{ duration: 7, repeat: Infinity, ease: 'linear', delay: i * 1.4 }}
              />
            ))}

          {/* water out of descending limb */}
          {[150, 260, 370].map((y, i) => (
            <Arrow key={`w${y}`} x={100} y={y} dir={-1} color="#1D64E0" show delay={i * 0.4} reduced={reduced} />
          ))}
          <text x="58" y="140" textAnchor="middle" className="anl-ion" fill="#1D64E0">
            H₂O
          </text>
          {/* NaCl out of TAL */}
          {[110, 190, 260].map((y, i) => (
            <Arrow key={`n${y}`} x={172} y={y} dir={1} color="#7A3FD0" show delay={i * 0.4} reduced={reduced} />
          ))}
          <text x="214" y="236" textAnchor="middle" className="anl-ion" fill="#7A3FD0">
            NaCl
          </text>
          {/* water out of CD — only with ADH */}
          {[180, 300, 410].map((y, i) => (
            <Arrow key={`c${y}`} x={272} y={y} dir={1} color="#1D64E0" show={adh} delay={i * 0.4} reduced={reduced} />
          ))}

          {/* osmolality badges */}
          {LOOP_BADGES.map((b) => (
            <g key={`${b.x}-${b.y}`}>
              <rect x={b.x - 17} y={b.y - 10} width="34" height="20" rx="10" fill="#fff" stroke="#E2E8F2" />
              <text x={b.x} y={b.y + 4} textAnchor="middle" className="acc-badge">
                {b.v}
              </text>
            </g>
          ))}
          <AnimatePresence mode="popLayout">
            {CD_BADGES[key].map((b, i) => (
              <motion.g key={`${key}-${i}`} initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: EASE_OUT, delay: i * 0.08 }} style={{ originX: `${b.x}px`, originY: `${b.y}px` }}>
                <rect x={b.x - 19} y={b.y - 10} width="38" height="20" rx="10" fill={adh ? '#0B8A5F' : '#fff'} stroke="#0B8A5F" />
                <text x={b.x} y={b.y + 4} textAnchor="middle" className="acc-badge" fill={adh ? '#fff' : '#0B8A5F'}>
                  {b.v}
                </text>
              </motion.g>
            ))}
          </AnimatePresence>
        </svg>
      </div>

      <ul className="anl-facts np-fa">
        <li>{isolateLatinRuns('شاخه نزولی فقط آب را از دست می‌دهد ← مایع تا نوک قوس غلیظ می‌شود.')}</li>
        <li>{isolateLatinRuns('TAL با NKCC2 فقط NaCl را بیرون می‌فرستد و آب را نگه می‌دارد ← interstitium غلیظ و مایع رقیق (~۱۰۰) می‌شود.')}</li>
        <li>
          {isolateLatinRuns(adh
            ? 'با ADH، AQP2 در مجرای جمع‌کننده قرار می‌گیرد و آب دنبال گرادیان مدولا خارج می‌شود ← ادرار غلیظ.'
            : 'بدون ADH (یا در nephrogenic DI) مجرای جمع‌کننده نفوذناپذیر می‌ماند ← ادرار رقیق، حتی رقیق‌تر از مایع TAL.')}
        </li>
        <li>{isolateLatinRuns('نوزادان قدرت تغلیظ کمتری دارند (حداکثر حدود ۶۰۰ تا ۸۰۰) — قوس هنله کوتاه‌تر و urea کمتر در مدولا.')}</li>
      </ul>
    </div>
  )
}
