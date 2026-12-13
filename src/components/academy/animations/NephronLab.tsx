import { AnimatePresence, motion } from 'framer-motion'
import { useState } from 'react'
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion'
import { isolateLatinRuns } from '../../../lib/bidiText'
import { EASE_OUT } from '../../motion/primitives'

// Interactive schematic nephron: tap a segment to see what it reabsorbs and
// which transporter does it; pick a diuretic to see where it blocks. Textbook
// physiology only — no doses. Fractions of filtered Na+ are the usual
// approximate teaching values.

type SegKey = 'glom' | 'pct' | 'tdl' | 'tal_thin' | 'tal' | 'dct' | 'cd'

interface Segment {
  key: SegKey
  name: string
  fa: string
  path: string
  color: string
  /** where ions cross the wall, and which side is "outside" (interstitium) */
  port?: { x: number; y: number; dx: number; dy: number; ion: string; transporter: string }
  naShare?: string
  facts: string[]
}

const SEGMENTS: Segment[] = [
  {
    key: 'glom',
    name: 'Glomerulus',
    fa: 'گلومرول',
    path: 'M86 70 m-30 0 a30 30 0 1 0 60 0 a30 30 0 1 0 -60 0',
    color: '#C0362C',
    facts: [
      'فیلتراسیون پلاسما از سد سه‌لایه: fenestrated endothelium، GBM و podocyte slit diaphragm',
      'Albumin به‌خاطر اندازه و بار منفی تقریباً عبور نمی‌کند — proteinuria یعنی آسیب این سد',
      'GFR با tone شریان آوران/وابران تنظیم می‌شود (Ang II بیشتر efferent را تنگ می‌کند)',
    ],
  },
  {
    key: 'pct',
    name: 'Proximal tubule',
    fa: 'توبول پروگزیمال',
    path: 'M114 84 C150 60 182 104 156 126 C130 148 160 190 192 172 C218 158 226 188 214 208',
    color: '#1D64E0',
    port: { x: 158, y: 128, dx: -1, dy: 0.3, ion: 'Na⁺', transporter: 'NHE3 · SGLT2' },
    naShare: '≈ ۶۵٪',
    facts: [
      'بازجذب تقریباً تمام glucose و amino acid، بیشتر HCO₃⁻ و phosphate',
      'Na⁺ از راه NHE3 و SGLT2؛ HCO₃⁻ به کمک carbonic anhydrase',
      'بازجذب ایزواسموتیک: آب به همان نسبت جذب می‌شود',
      'اختلال عمومی این قطعه = Fanconi syndrome؛ نقص HCO₃⁻ = proximal (type 2) RTA',
    ],
  },
  {
    key: 'tdl',
    name: 'Thin descending limb',
    fa: 'شاخه نزولی نازک',
    path: 'M214 208 L214 452',
    color: '#0F8B8D',
    port: { x: 214, y: 330, dx: -1, dy: 0, ion: 'H₂O', transporter: 'AQP1' },
    facts: [
      'نفوذپذیر به آب (AQP1)، تقریباً نفوذناپذیر به املاح',
      'آب به سمت interstitium هیپرتونیک مدولا می‌رود ← اسمولالیته مایع تا نوک قوس بالا می‌رود',
    ],
  },
  {
    key: 'tal_thin',
    name: 'Thin ascending limb',
    fa: 'شاخه صعودی نازک',
    path: 'M214 452 C214 492 254 492 254 452 L254 372',
    color: '#5C7291',
    facts: ['نفوذناپذیر به آب', 'NaCl به‌صورت passive خارج می‌شود ← مایع شروع به رقیق شدن می‌کند'],
  },
  {
    key: 'tal',
    name: 'Thick ascending limb',
    fa: 'شاخه صعودی ضخیم (TAL)',
    path: 'M254 372 L254 150',
    color: '#7A3FD0',
    port: { x: 254, y: 262, dx: 1, dy: 0, ion: 'Na⁺ K⁺ 2Cl⁻', transporter: 'NKCC2' },
    naShare: '≈ ۲۵٪',
    facts: [
      'NKCC2 در غشای لومینال؛ K⁺ از راه ROMK به لومن برمی‌گردد ← پتانسیل لومن مثبت',
      'همین پتانسیل مثبت، Ca²⁺ و Mg²⁺ را paracellular جذب می‌کند',
      'نفوذناپذیر به آب = diluting segment؛ موتور گرادیان مدولا',
      'نقص ژنتیکی این قطعه = Bartter syndrome',
    ],
  },
  {
    key: 'dct',
    name: 'Distal convoluted tubule',
    fa: 'توبول دیستال',
    path: 'M254 150 C254 112 292 104 300 132 C308 160 330 152 334 128',
    color: '#E0A030',
    port: { x: 300, y: 134, dx: 1, dy: 0.4, ion: 'Na⁺ Cl⁻', transporter: 'NCC' },
    naShare: '≈ ۵٪',
    facts: [
      'Na⁺ و Cl⁻ از راه NCC (thiazide-sensitive)',
      'بازجذب فعال Ca²⁺ (TRPV5) تحت اثر PTH',
      'macula densa در انتهای TAL درست کنار گلومرول خودش قرار دارد',
      'نقص ژنتیکی NCC = Gitelman syndrome',
    ],
  },
  {
    key: 'cd',
    name: 'Collecting duct',
    fa: 'مجرای جمع‌کننده',
    path: 'M334 128 C342 106 362 108 362 140 L362 540',
    color: '#0B8A5F',
    port: { x: 362, y: 470, dx: -1, dy: 0, ion: 'Na⁺', transporter: 'ENaC' },
    naShare: '≈ ۲–۳٪',
    facts: [
      'Principal cell: ENaC و ROMK تحت اثر aldosterone؛ AQP2 تحت اثر ADH',
      'Intercalated cell (type A): ترشح H⁺ با H⁺-ATPase',
      'تنظیم نهایی Na⁺، K⁺، اسید و غلظت ادرار همین‌جاست',
      'Liddle (gain of ENaC)، PHA1، nephrogenic DI و distal (type 1) RTA',
    ],
  },
]

interface Drug {
  key: string
  name: string
  seg: SegKey
  target: string
  effects: string
}

const DRUGS: Drug[] = [
  { key: 'acz', name: 'Acetazolamide', seg: 'pct', target: 'Carbonic anhydrase', effects: 'بیکربنات‌اوری ← metabolic acidosis هیپرکلرمیک' },
  { key: 'man', name: 'Mannitol', seg: 'pct', target: 'Osmotic (PCT + descending limb)', effects: 'دیورز اسموتیک؛ آب بیشتر از Na دفع می‌شود' },
  { key: 'sglt2', name: 'SGLT2 inhibitor', seg: 'pct', target: 'SGLT2', effects: 'گلوکوزوری و ناتریورز خفیف' },
  { key: 'loop', name: 'Furosemide', seg: 'tal', target: 'NKCC2', effects: 'hypokalemia، metabolic alkalosis، hypercalciuria' },
  { key: 'thz', name: 'Thiazide', seg: 'dct', target: 'NCC', effects: 'hypokalemia، hyponatremia، hypomagnesemia، hypocalciuria' },
  { key: 'ami', name: 'Amiloride', seg: 'cd', target: 'ENaC', effects: 'K⁺-sparing ← خطر hyperkalemia' },
  { key: 'spi', name: 'Spironolactone', seg: 'cd', target: 'Mineralocorticoid receptor', effects: 'K⁺-sparing ← خطر hyperkalemia' },
]

const FLOW_PATH = SEGMENTS.filter((s) => s.key !== 'glom')
  .map((s) => s.path)
  .join(' ')

export function NephronLab() {
  const reduced = usePrefersReducedMotion()
  const [sel, setSel] = useState<SegKey>('tal')
  const [drug, setDrug] = useState<string | null>(null)
  const seg = SEGMENTS.find((s) => s.key === sel)!
  const activeDrug = DRUGS.find((d) => d.key === drug) ?? null
  const blocked = !!activeDrug && activeDrug.seg === sel

  function pickSeg(k: SegKey) {
    setSel(k)
    if (activeDrug && activeDrug.seg !== k) setDrug(null)
  }
  function pickDrug(d: Drug) {
    if (drug === d.key) {
      setDrug(null)
      return
    }
    setDrug(d.key)
    setSel(d.seg)
  }

  return (
    <div className="anl" dir="rtl">
      <div className="anl-stage" dir="ltr">
        <svg viewBox="0 0 420 560" role="img" aria-label="Interactive nephron: tap a segment">
          <defs>
            <linearGradient id="anl-med" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#F4F8FE" />
              <stop offset="0.42" stopColor="#F4F8FE" />
              <stop offset="0.43" stopColor="#EAF1FC" />
              <stop offset="1" stopColor="#D4E2F7" />
            </linearGradient>
          </defs>
          <rect x="0" y="0" width="420" height="560" rx="18" fill="url(#anl-med)" />
          <line x1="12" y1="236" x2="408" y2="236" stroke="#C9D8EE" strokeDasharray="4 6" />
          <text x="16" y="226" className="anl-zone">Cortex</text>
          <text x="16" y="254" className="anl-zone">Medulla</text>
          <text x="16" y="548" className="anl-zone">Papilla</text>

          {/* afferent / efferent arterioles */}
          <path d="M20 40 C40 48 50 56 60 62" stroke="#E07A72" strokeWidth="7" fill="none" strokeLinecap="round" />
          <path d="M60 80 C46 92 34 98 18 104" stroke="#B5524A" strokeWidth="5" fill="none" strokeLinecap="round" />

          {/* tubule body */}
          {SEGMENTS.filter((s) => s.key !== 'glom').map((s) => {
            const on = s.key === sel
            return (
              <g key={s.key}>
                <motion.path
                  d={s.path}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={false}
                  animate={{
                    stroke: on ? s.color : '#B8C6DB',
                    strokeWidth: on ? 15 : 12,
                    opacity: on ? 1 : 0.85,
                  }}
                  transition={{ duration: 0.3 }}
                />
              </g>
            )
          })}
          {/* luminal fluid flow */}
          {!reduced && <path d={FLOW_PATH} className="anl-flow" fill="none" />}

          {/* glomerulus */}
          <motion.g initial={false} animate={{ scale: sel === 'glom' ? 1.06 : 1 }} style={{ originX: '86px', originY: '70px' }}>
            <circle cx="86" cy="70" r="32" fill="#fff" stroke={sel === 'glom' ? '#C0362C' : '#B8C6DB'} strokeWidth="4" />
            <path
              d="M66 70 c4 -14 12 -14 14 -2 c2 12 10 12 12 0 c2 -12 10 -12 12 0 M70 80 c4 8 10 8 12 0 c2 -8 8 -8 12 0"
              stroke="#C0362C"
              strokeWidth="3.5"
              fill="none"
              strokeLinecap="round"
            />
          </motion.g>

          {/* macula densa marker */}
          <circle cx="254" cy="154" r="5" fill="#111827" />
          <text x="244" y="150" textAnchor="end" className="anl-md">macula densa</text>

          {/* hit areas (wide, invisible) */}
          {SEGMENTS.map((s) => (
            <path
              key={`hit-${s.key}`}
              d={s.path}
              className="anl-hit"
              stroke="transparent"
              strokeWidth={s.key === 'glom' ? 1 : 30}
              fill={s.key === 'glom' ? 'transparent' : 'none'}
              onClick={() => pickSeg(s.key)}
              role="button"
              aria-label={s.name}
            />
          ))}

          {/* ion transport at the selected segment */}
          <AnimatePresence>
            {seg.port && (
              <motion.g key={`${sel}-${blocked}`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <IonStream port={seg.port} blocked={blocked} reduced={reduced} color={seg.color} />
              </motion.g>
            )}
          </AnimatePresence>
        </svg>
      </div>

      <div className="anl-side">
        <div className="anl-drugs" dir="ltr">
          {DRUGS.map((d) => (
            <button key={d.key} type="button" className={`anl-drug${drug === d.key ? ' on' : ''}`} onClick={() => pickDrug(d)}>
              {d.name}
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={sel + (activeDrug?.key ?? '')}
            className="anl-info"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.25, ease: EASE_OUT }}
          >
            <div className="anl-info-head">
              <span className="anl-swatch" style={{ background: seg.color }} />
              <div>
                <b dir="ltr">{seg.name}</b>
                <span className="np-small np-fa">{seg.fa}</span>
              </div>
              {seg.naShare && (
                <span className="anl-share np-fa">
                  بازجذب Na⁺ فیلترشده: <b>{seg.naShare}</b>
                </span>
              )}
            </div>
            {activeDrug && (
              <div className="anl-block np-fa">
                <span className="anl-block-x" aria-hidden="true">
                  ⊘
                </span>
                <div>
                  <b dir="ltr">
                    {activeDrug.name} → {activeDrug.target}
                  </b>
                  <span>{isolateLatinRuns(activeDrug.effects)}</span>
                </div>
              </div>
            )}
            <ul className="anl-facts np-fa">
              {seg.facts.map((f, i) => (
                <motion.li key={i} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: 0.05 + i * 0.05, duration: 0.25 }}>
                  {isolateLatinRuns(f)}
                </motion.li>
              ))}
            </ul>
          </motion.div>
        </AnimatePresence>
        <p className="np-small np-fa anl-hint">روی هر قطعه بزن، یا یک دیورتیک انتخاب کن تا محل اثرش را ببینی.</p>
      </div>
    </div>
  )
}

function IonStream({
  port,
  blocked,
  reduced,
  color,
}: {
  port: NonNullable<Segment['port']>
  blocked: boolean
  reduced: boolean
  color: string
}) {
  const dist = 46
  const tx = port.dx * dist
  const ty = port.dy * dist
  const labelX = port.x + port.dx * (dist + 8)
  const labelY = port.y + port.dy * (dist + 8) - 14
  return (
    <g>
      {/* transporter */}
      <circle cx={port.x + port.dx * 9} cy={port.y + port.dy * 9} r="7" fill="#fff" stroke={blocked ? '#C0362C' : color} strokeWidth="3" />
      {blocked && (
        <motion.g initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }} style={{ originX: `${port.x + port.dx * 9}px`, originY: `${port.y + port.dy * 9}px` }}>
          <line x1={port.x + port.dx * 9 - 6} y1={port.y + port.dy * 9 - 6} x2={port.x + port.dx * 9 + 6} y2={port.y + port.dy * 9 + 6} stroke="#C0362C" strokeWidth="3" strokeLinecap="round" />
          <line x1={port.x + port.dx * 9 + 6} y1={port.y + port.dy * 9 - 6} x2={port.x + port.dx * 9 - 6} y2={port.y + port.dy * 9 + 6} stroke="#C0362C" strokeWidth="3" strokeLinecap="round" />
        </motion.g>
      )}
      {[0, 1, 2, 3].map((i) =>
        reduced ? (
          <circle key={i} cx={port.x + (tx * (i + 1)) / 5} cy={port.y + (ty * (i + 1)) / 5 + (i % 2 ? 4 : -4)} r="4" fill={blocked ? '#C0362C' : color} opacity={blocked && i > 0 ? 0 : 0.85} />
        ) : (
          <motion.circle
            key={i}
            r="4"
            cx={port.x}
            cy={port.y + (i % 2 ? 4 : -4)}
            fill={blocked ? '#C0362C' : color}
            initial={{ x: 0, y: 0, opacity: 0 }}
            animate={
              blocked
                ? { x: [0, tx * 0.18, 0], y: [0, ty * 0.18, 0], opacity: [0, 1, 0] }
                : { x: [0, tx], y: [0, ty], opacity: [0, 1, 0] }
            }
            transition={{ duration: blocked ? 0.9 : 1.5, repeat: Infinity, delay: i * 0.37, ease: 'easeInOut' }}
          />
        )
      )}
      <text x={labelX} y={labelY} textAnchor={port.dx > 0 ? 'start' : 'end'} className="anl-ion" fill={blocked ? '#C0362C' : color}>
        {port.ion}
      </text>
      <text x={labelX} y={labelY + 14} textAnchor={port.dx > 0 ? 'start' : 'end'} className="anl-tr">
        {port.transporter}
      </text>
    </g>
  )
}
