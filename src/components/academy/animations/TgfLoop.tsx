import { AnimatePresence, motion } from 'framer-motion'
import { useState } from 'react'
import { usePrefersReducedMotion } from '../../../hooks/usePrefersReducedMotion'
import { isolateLatinRuns } from '../../../lib/bidiText'
import { EASE_OUT } from '../../motion/primitives'

// Tubuloglomerular feedback: change the NaCl reaching the macula densa and
// watch the afferent arteriole respond. Qualitative only.

type Level = 'low' | 'normal' | 'high'

const STATE: Record<Level, { afferent: number; gfr: string; renin: string; label: string; text: string[] }> = {
  low: {
    afferent: 15,
    gfr: '↑ برمی‌گردد',
    renin: '↑',
    label: 'NaCl کم',
    text: [
      'macula densa کاهش NaCl را حس می‌کند (افت GFR یا جریان آهسته)',
      'گشادشدن شریان آوران (NO، prostaglandins) + آزادشدن renin از سلول‌های JG',
      'Ang II شریان وابران را تنگ می‌کند ← GFR به سمت طبیعی برمی‌گردد',
      'به همین دلیل NSAID و ACEi در کم‌حجمی می‌توانند GFR را بیندازند',
    ],
  },
  normal: {
    afferent: 10,
    gfr: 'پایدار',
    renin: '—',
    label: 'طبیعی',
    text: ['تحویل NaCl به macula densa در حد طبیعی است؛ tone شریان آوران ثابت می‌ماند و GFR هر nephron پایدار است.'],
  },
  high: {
    afferent: 5,
    gfr: '↓ کم می‌شود',
    renin: '↓',
    label: 'NaCl زیاد',
    text: [
      'macula densa افزایش NaCl را از راه NKCC2 حس می‌کند (GFR بالا)',
      'آزادشدن adenosine/ATP ← تنگی شریان آوران',
      'GFR آن nephron کم می‌شود و ترشح renin مهار می‌شود',
      'loop diuretic با بستن NKCC2 در macula densa این حس را مختل می‌کند',
    ],
  },
}

export function TgfLoop() {
  const reduced = usePrefersReducedMotion()
  const [lvl, setLvl] = useState<Level>('normal')
  const st = STATE[lvl]
  const naclDots = lvl === 'low' ? 2 : lvl === 'normal' ? 4 : 8

  return (
    <div className="atgf" dir="rtl">
      <div className="np-seg atgf-seg" role="radiogroup" aria-label="NaCl delivery">
        {(['low', 'normal', 'high'] as Level[]).map((l) => (
          <button key={l} type="button" role="radio" aria-checked={lvl === l} className={lvl === l ? 'on' : ''} onClick={() => setLvl(l)}>
            {STATE[l].label}
          </button>
        ))}
      </div>

      <div className="atgf-stage" dir="ltr">
        <svg viewBox="0 0 360 260" role="img" aria-label="Tubuloglomerular feedback">
          <rect width="360" height="260" rx="18" fill="#F4F8FE" />
          {/* afferent arteriole */}
          <motion.path
            d="M10 120 C60 120 90 124 128 128"
            stroke="#E07A72"
            fill="none"
            strokeLinecap="round"
            initial={false}
            animate={{ strokeWidth: st.afferent }}
            transition={{ duration: 0.7, ease: EASE_OUT }}
          />
          <text x="14" y="100" className="anl-tr">Afferent</text>
          {/* efferent arteriole */}
          <motion.path
            d="M128 150 C90 168 60 176 10 184"
            stroke="#B5524A"
            fill="none"
            strokeLinecap="round"
            initial={false}
            animate={{ strokeWidth: lvl === 'low' ? 5 : 7 }}
            transition={{ duration: 0.7, ease: EASE_OUT }}
          />
          <text x="14" y="206" className="anl-tr">Efferent</text>
          {/* glomerulus */}
          <circle cx="160" cy="138" r="38" fill="#fff" stroke="#B8C6DB" strokeWidth="4" />
          <path d="M136 138 c5 -16 14 -16 16 -2 c2 14 12 14 14 0 c2 -14 12 -14 14 0" stroke="#C0362C" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          {/* blood flow into the glomerulus */}
          {!reduced && (
            <motion.circle
              r="3"
              fill="#fff"
              initial={{ cx: 14, cy: 120, opacity: 0 }}
              animate={{ cx: [14, 126], cy: [120, 128], opacity: [0, 1, 0] }}
              transition={{ duration: lvl === 'high' ? 2.2 : lvl === 'low' ? 1.1 : 1.6, repeat: Infinity, ease: 'linear' }}
            />
          )}
          {/* TAL passing the macula densa */}
          <path d="M350 40 L230 40 C204 40 196 70 200 96" stroke="#7A3FD0" strokeWidth="16" fill="none" strokeLinecap="round" opacity="0.85" />
          <rect x="186" y="92" width="26" height="14" rx="6" fill="#111827" />
          <text x="226" y="112" className="anl-md">macula densa</text>
          {/* NaCl in the tubule */}
          <AnimatePresence>
            {Array.from({ length: naclDots }).map((_, i) => (
              <motion.circle
                key={`${lvl}-${i}`}
                r="3.2"
                fill="#fff"
                initial={{ cx: 340, cy: 40, opacity: 0 }}
                animate={reduced ? { cx: 330 - i * 14, opacity: 1 } : { cx: [340, 232], opacity: [0, 1, 1, 0] }}
                exit={{ opacity: 0 }}
                transition={reduced ? { duration: 0.2 } : { duration: 1.6, repeat: Infinity, delay: (i * 1.6) / naclDots, ease: 'linear' }}
              />
            ))}
          </AnimatePresence>
          <text x="300" y="70" textAnchor="middle" className="anl-ion" fill="#7A3FD0">
            NaCl
          </text>
          {/* signal arrow from macula densa to afferent */}
          <AnimatePresence mode="wait">
            {lvl !== 'normal' && (
              <motion.g key={lvl} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                <motion.path
                  d="M186 100 C160 86 140 96 120 112"
                  stroke={lvl === 'high' ? '#C0362C' : '#0B8A5F'}
                  strokeWidth="2.5"
                  strokeDasharray="5 5"
                  fill="none"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.6 }}
                />
                <text x="132" y="84" className="anl-tr" textAnchor="middle">
                  {lvl === 'high' ? 'adenosine' : 'NO · PG · renin'}
                </text>
              </motion.g>
            )}
          </AnimatePresence>
          {/* readouts */}
          <g transform="translate(222 176)">
            <rect width="126" height="68" rx="12" fill="#fff" stroke="#E2E8F2" />
            <text x="12" y="24" className="anl-tr">GFR</text>
            <text x="12" y="52" className="anl-tr">Renin</text>
            <motion.text key={`g-${lvl}`} x="114" y="25" textAnchor="end" className="atgf-val" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
              {st.gfr}
            </motion.text>
            <motion.text key={`r-${lvl}`} x="114" y="53" textAnchor="end" className="atgf-val" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.4 }}>
              {st.renin}
            </motion.text>
          </g>
        </svg>
      </div>

      <AnimatePresence mode="wait">
        <motion.ul key={lvl} className="anl-facts np-fa" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          {st.text.map((t, i) => (
            <motion.li key={i} initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.08 }}>
              {isolateLatinRuns(t)}
            </motion.li>
          ))}
        </motion.ul>
      </AnimatePresence>
    </div>
  )
}
