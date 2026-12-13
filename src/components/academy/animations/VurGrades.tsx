import { AnimatePresence, motion } from 'framer-motion'
import { useMemo, useState } from 'react'
import { isolateLatinRuns } from '../../../lib/bidiText'
import { EASE_OUT } from '../../motion/primitives'

// VUR grading (International Reflux Study) on a schematic VCUG: slide from
// grade I to V and watch contrast climb, the ureter widen and twist, and the
// calyceal fornices go from sharp to blunted to clubbed.

const ROMAN = ['I', 'II', 'III', 'IV', 'V']

const GRADE_TEXT: string[] = [
  'Reflux فقط به ureter می‌رسد و به لگنچه نمی‌رسد.',
  'Reflux به ureter، pelvis و calyces می‌رسد، بدون dilation؛ fornixها تیز می‌مانند.',
  'Dilation خفیف تا متوسط ureter و pelvis؛ blunting خفیف fornixها.',
  'Dilation متوسط و tortuosity ureter؛ fornixها کاملاً blunted ولی papillary impressions حفظ شده.',
  'Dilation شدید و tortuosity واضح ureter، pelvis و calyces؛ papillary impressions دیگر دیده نمی‌شود.',
]

const CONTRAST = '#273245'

/** ureter from bladder (bottom) up to the pelvis, with a sine twist */
function ureterPath(amp: number): string {
  const top = 150
  const bottom = 340
  const n = 8
  let d = `M150 ${bottom}`
  for (let i = 1; i <= n; i++) {
    const y = bottom - ((bottom - top) * i) / n
    const x = 150 + (i < n ? Math.sin(i * 1.35) * amp : 0)
    const py = bottom - ((bottom - top) * (i - 0.5)) / n
    const px = 150 + Math.sin((i - 0.5) * 1.35) * amp * 1.25
    d += ` Q${px.toFixed(1)} ${py.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`
  }
  return d
}

const CALYCES = [
  { x: 112, y: 74, a: -35 },
  { x: 150, y: 58, a: 0 },
  { x: 188, y: 74, a: 35 },
  { x: 122, y: 112, a: -70 },
  { x: 178, y: 112, a: 70 },
]

function Calyx({ x, y, a, grade, filled }: { x: number; y: number; a: number; grade: number; filled: boolean }) {
  // sharp cup (I–II) → slightly blunt (III) → round club (IV) → balloon (V)
  const r = [0, 0, 7, 10, 14][grade - 1]
  const fill = filled ? CONTRAST : '#fff'
  return (
    <g transform={`rotate(${a} ${x} ${y})`}>
      {grade <= 2 ? (
        <motion.path
          key="cup"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, fill }}
          transition={{ duration: 0.35 }}
          d={`M${x - 9} ${y - 7} Q${x - 6} ${y + 2} ${x} ${y + 6} Q${x + 6} ${y + 2} ${x + 9} ${y - 7} Q${x} ${y - 1} ${x - 9} ${y - 7} Z`}
          stroke={CONTRAST}
          strokeWidth="2"
        />
      ) : (
        <motion.circle
          key="club"
          cx={x}
          cy={y}
          initial={{ r: 4 }}
          animate={{ r, fill }}
          transition={{ duration: 0.5, ease: EASE_OUT }}
          stroke={CONTRAST}
          strokeWidth="2"
        />
      )}
      {/* papillary impression survives up to grade IV */}
      {filled && grade >= 3 && grade <= 4 && (
        <motion.path
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          d={`M${x - r * 0.55} ${y - r * 0.55} Q${x} ${y + r * 0.1} ${x + r * 0.55} ${y - r * 0.55}`}
          stroke="#fff"
          strokeWidth="2"
          fill="none"
        />
      )}
    </g>
  )
}

export function VurGrades() {
  const [grade, setGrade] = useState(3)
  const amp = [0, 0, 3, 11, 22][grade - 1]
  const width = [6, 6, 10, 15, 22][grade - 1]
  const pelvisR = [9, 10, 15, 21, 28][grade - 1]
  const reachesPelvis = grade >= 2
  const path = useMemo(() => ureterPath(amp), [amp])

  return (
    <div className="avur" dir="rtl">
      <div className="avur-stage" dir="ltr">
        <svg viewBox="0 0 300 420" role="img" aria-label={`Vesicoureteral reflux grade ${ROMAN[grade - 1]}`}>
          <rect x="0" y="0" width="300" height="420" rx="18" fill="#F4F6FA" />
          {/* kidney outline */}
          <path
            d="M150 30 C215 30 238 80 230 120 C224 150 196 160 182 148 C170 138 130 138 118 148 C104 160 76 150 70 120 C62 80 85 30 150 30 Z"
            fill="#fff"
            stroke="#C5CEDC"
            strokeWidth="2.5"
          />
          {/* calyx stems */}
          {CALYCES.map((c, i) => (
            <motion.line
              key={`st-${i}`}
              x1="150"
              y1="140"
              x2={c.x}
              y2={c.y}
              stroke={reachesPelvis ? CONTRAST : '#D5DBE5'}
              initial={false}
              animate={{ strokeWidth: [3, 3, 4, 6, 8][grade - 1] }}
              strokeLinecap="round"
            />
          ))}
          {CALYCES.map((c, i) => (
            <Calyx key={i} {...c} grade={grade} filled={reachesPelvis} />
          ))}
          {/* pelvis */}
          <motion.circle
            cx="150"
            cy="142"
            initial={false}
            animate={{ r: pelvisR, fill: reachesPelvis ? CONTRAST : '#fff' }}
            transition={{ duration: 0.5, ease: EASE_OUT }}
            stroke={reachesPelvis ? CONTRAST : '#C5CEDC'}
            strokeWidth="2"
          />

          {/* empty ureter outline */}
          <motion.path d={path} initial={false} animate={{ d: path, strokeWidth: width + 4 }} stroke="#C5CEDC" fill="none" strokeLinecap="round" transition={{ duration: 0.5 }} />
          <motion.path d={path} initial={false} animate={{ d: path, strokeWidth: width }} stroke="#fff" fill="none" strokeLinecap="round" transition={{ duration: 0.5 }} />
          {/* contrast climbing from the bladder */}
          <motion.path
            key={grade}
            d={path}
            stroke={CONTRAST}
            strokeWidth={width}
            fill="none"
            strokeLinecap="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: grade === 1 ? 0.62 : 1 }}
            transition={{ duration: 1.1, ease: EASE_OUT }}
          />

          {/* bladder full of contrast */}
          <ellipse cx="150" cy="362" rx="70" ry="34" fill={CONTRAST} />
          <text x="150" y="367" textAnchor="middle" className="avur-blad">
            Bladder
          </text>
          <text x="150" y="408" textAnchor="middle" className="avur-cap">
            VCUG (schematic)
          </text>
        </svg>
      </div>

      <div className="avur-side">
        <div className="avur-grades" role="radiogroup" aria-label="VUR grade">
          {ROMAN.map((r, i) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={grade === i + 1}
              className={`avur-g${grade === i + 1 ? ' on' : ''}`}
              onClick={() => setGrade(i + 1)}
            >
              {grade === i + 1 && <motion.span layoutId="avur-pill" className="avur-pill" transition={{ type: 'spring', stiffness: 500, damping: 34 }} />}
              <span className="avur-g-t">{r}</span>
            </button>
          ))}
        </div>
        <input
          type="range"
          min={1}
          max={5}
          step={1}
          value={grade}
          onChange={(e) => setGrade(Number(e.target.value))}
          className="avur-range"
          aria-label="VUR grade"
          dir="ltr"
        />
        <AnimatePresence mode="wait">
          <motion.p
            key={grade}
            className="avur-text np-fa"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22 }}
          >
            <bdi>Grade {ROMAN[grade - 1]}</bdi> — {isolateLatinRuns(GRADE_TEXT[grade - 1])}
          </motion.p>
        </AnimatePresence>
        <p className="np-small np-fa">{isolateLatinRuns('طبقه‌بندی International Reflux Study؛ شکل شماتیک است، نه تصویر واقعی.')}</p>
      </div>
    </div>
  )
}
