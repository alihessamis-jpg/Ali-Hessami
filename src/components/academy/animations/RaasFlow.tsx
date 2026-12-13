import { AnimatePresence, motion } from 'framer-motion'
import { useEffect, useState } from 'react'
import { isolateLatinRuns } from '../../../lib/bidiText'
import { EASE_OUT } from '../../motion/primitives'

// RAAS as a cascade that plays step by step. Pick a drug to see where the
// cascade is cut and which steps downstream go quiet.

interface Step {
  id: string
  title: string
  where: string
  fa: string
}

const STEPS: Step[] = [
  { id: 'trigger', title: '↓ Renal perfusion · ↓ NaCl at macula densa · β1 sympathetic', where: 'Trigger', fa: 'افت فشار پرفیوژن کلیه، کاهش NaCl رسیده به macula densa یا تحریک سمپاتیک' },
  { id: 'renin', title: 'Renin', where: 'Juxtaglomerular cells', fa: 'سلول‌های JG در دیواره شریان آوران renin آزاد می‌کنند' },
  { id: 'ang1', title: 'Angiotensinogen → Angiotensin I', where: 'Liver → plasma', fa: 'renin، angiotensinogen کبدی را به Ang I تبدیل می‌کند' },
  { id: 'ang2', title: 'Angiotensin I → Angiotensin II', where: 'ACE (pulmonary endothelium)', fa: 'ACE، Ang I را به Ang II تبدیل می‌کند و bradykinin را هم تجزیه می‌کند' },
  { id: 'at1', title: 'AT1 receptor', where: 'Target tissues', fa: 'تقریباً همه اثرات اصلی Ang II از راه گیرنده AT1 است' },
]

const EFFECTS = [
  { id: 'vaso', t: 'Vasoconstriction', fa: 'تنگی شریانچه‌ها ← ↑ BP' },
  { id: 'eff', t: 'Efferent > afferent', fa: 'تنگی بیشتر efferent ← حفظ GFR در کم‌حجمی' },
  { id: 'aldo', t: 'Aldosterone', fa: 'از adrenal ← ↑ ENaC، بازجذب Na⁺ و ترشح K⁺/H⁺' },
  { id: 'adh', t: 'ADH + thirst', fa: 'آزادشدن ADH و تحریک تشنگی' },
]

interface Drug {
  key: string
  name: string
  /** index in STEPS where the cascade stops (that step and everything after go quiet), or 'aldo' for MRA */
  cut: number | 'aldo'
  note: string
}

const DRUGS: Drug[] = [
  { key: 'dri', name: 'Aliskiren', cut: 2, note: 'Direct renin inhibitor — تبدیل angiotensinogen متوقف می‌شود' },
  { key: 'acei', name: 'ACE inhibitor', cut: 3, note: 'ساخت Ang II کم می‌شود؛ bradykinin تجزیه نمی‌شود ← cough و angioedema' },
  { key: 'arb', name: 'ARB', cut: 4, note: 'Ang II ساخته می‌شود ولی به AT1 نمی‌چسبد؛ bradykinin تغییری نمی‌کند' },
  { key: 'mra', name: 'Spironolactone', cut: 'aldo', note: 'فقط اثر aldosterone در مجرای جمع‌کننده مهار می‌شود ← خطر hyperkalemia' },
]

export function RaasFlow() {
  const [shown, setShown] = useState(STEPS.length + 1)
  const [playing, setPlaying] = useState(false)
  const [drug, setDrug] = useState<Drug | null>(null)
  const total = STEPS.length + 1 // + effects row

  useEffect(() => {
    if (!playing) return
    if (shown >= total) {
      setPlaying(false)
      return
    }
    const t = window.setTimeout(() => setShown((n) => n + 1), 900)
    return () => window.clearTimeout(t)
  }, [playing, shown, total])

  function play() {
    setShown(1)
    setPlaying(true)
  }

  const cutAt = drug && typeof drug.cut === 'number' ? drug.cut : Infinity
  const effectsOff = cutAt <= STEPS.length

  return (
    <div className="araas" dir="rtl">
      <div className="araas-ctl">
        <button type="button" className="np-btn sm" onClick={play}>
          {playing ? '…' : '▶ پخش مرحله‌به‌مرحله'}
        </button>
        <div className="anl-drugs" dir="ltr">
          {DRUGS.map((d) => (
            <button key={d.key} type="button" className={`anl-drug${drug?.key === d.key ? ' on' : ''}`} onClick={() => setDrug((c) => (c?.key === d.key ? null : d))}>
              {d.name}
            </button>
          ))}
        </div>
      </div>

      <AnimatePresence>
        {drug && (
          <motion.div className="anl-block np-fa" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <span className="anl-block-x" aria-hidden="true">
              ⊘
            </span>
            <div>
              <b dir="ltr">{drug.name}</b>
              <span>{isolateLatinRuns(drug.note)}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <ol className="araas-list">
        {STEPS.map((s, i) => {
          const visible = i < shown
          const off = i >= cutAt
          return (
            <li key={s.id} className="araas-li">
              {i > 0 && (
                <div className="araas-arrow" aria-hidden="true">
                  <motion.span
                    className="araas-arrow-line"
                    initial={false}
                    animate={{ scaleY: visible ? 1 : 0, background: off ? '#E3C3C0' : '#111827' }}
                    transition={{ duration: 0.35, ease: EASE_OUT }}
                  />
                  {i === cutAt && (
                    <motion.span className="araas-cut" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 500, damping: 18 }}>
                      ⊘
                    </motion.span>
                  )}
                </div>
              )}
              <motion.div
                className={`araas-node${off ? ' off' : ''}`}
                initial={false}
                animate={{ opacity: visible ? (off ? 0.4 : 1) : 0, y: visible ? 0 : 10, scale: visible ? 1 : 0.97 }}
                transition={{ duration: 0.4, ease: EASE_OUT }}
              >
                <span className="araas-where" dir="ltr">
                  {s.where}
                </span>
                <b dir="ltr">{s.title}</b>
                <span className="np-small np-fa">{isolateLatinRuns(s.fa)}</span>
              </motion.div>
            </li>
          )
        })}
        <li className="araas-li">
          <div className="araas-arrow" aria-hidden="true">
            <motion.span
              className="araas-arrow-line"
              initial={false}
              animate={{ scaleY: shown >= total ? 1 : 0, background: effectsOff ? '#E3C3C0' : '#111827' }}
            />
          </div>
          <div className="araas-effects">
            {EFFECTS.map((e, j) => {
              const visible = shown >= total
              const off = effectsOff || (drug?.cut === 'aldo' && e.id === 'aldo')
              return (
                <motion.div
                  key={e.id}
                  className={`araas-eff${off ? ' off' : ''}`}
                  initial={false}
                  animate={{ opacity: visible ? (off ? 0.4 : 1) : 0, y: visible ? 0 : 10 }}
                  transition={{ duration: 0.35, delay: visible ? j * 0.08 : 0, ease: EASE_OUT }}
                >
                  {off && drug?.cut === 'aldo' && <span className="araas-cut sm">⊘</span>}
                  <b dir="ltr">{e.t}</b>
                  <span className="np-small np-fa">{isolateLatinRuns(e.fa)}</span>
                </motion.div>
              )
            })}
          </div>
        </li>
      </ol>
      <motion.p className="araas-feedback np-fa" initial={false} animate={{ opacity: shown >= total ? 1 : 0 }}>
        {isolateLatinRuns('↺ Negative feedback: افزایش فشار و حجم ← کاهش ترشح renin؛ Ang II هم مستقیماً renin را مهار می‌کند.')}
      </motion.p>
    </div>
  )
}
