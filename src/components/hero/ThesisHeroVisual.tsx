import { useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import { HeroScene } from './HeroScene'
import { LusLungStage } from './LusLungStage'

// Thesis hero pieces: the 3D lungs + B-mode/IVC panel (falls back to the 2D
// canvas scene without WebGL), and the English motion-graphic title.

export function ThesisHeroStage() {
  const [webgl, setWebgl] = useState(true)
  return (
    <div className="th-stage" aria-hidden="true">
      {webgl ? (
        <>
          <LusLungStage className="th-lungs" onFail={() => setWebgl(false)} />
          <div className="th-panel">
            <HeroScene scene="lusPanel" page="thesis-panel" className="hero-scene" />
          </div>
        </>
      ) : (
        <HeroScene scene="lus" page="thesis" className="hero-scene" />
      )}
      {webgl && <span className="th-credit">3D lungs: “Lung Segmentation” by ShruthiR · CC BY 4.0</span>}
    </div>
  )
}

const LINE1 = ['Lung', 'Ultrasound']
const LINE2 = ['Guided', 'Dry', 'Weight']

export function ThesisHeroTitle() {
  const reduce = useReducedMotion()
  const word = (w: string, i: number) => (
    <motion.span
      key={w}
      className="th-word"
      initial={reduce ? false : { opacity: 0, y: 18, filter: 'blur(8px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: 0.7, delay: 0.15 + i * 0.12, ease: [0.22, 1, 0.36, 1] }}
    >
      {w}
    </motion.span>
  )
  return (
    <div className="th-titlebox" dir="ltr">
      <motion.span
        className="th-eyebrow"
        initial={reduce ? false : { opacity: 0, letterSpacing: '0.4em' }}
        animate={{ opacity: 1, letterSpacing: '0.18em' }}
        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1] }}
      >
        FELLOWSHIP THESIS · RANDOMIZED TRIAL
      </motion.span>
      <h1 className="th-title">
        <span className="th-line">{LINE1.map((w, i) => word(w, i))}</span>
        <span className="th-line th-line--grad">{LINE2.map((w, i) => word(w, i + LINE1.length))}</span>
        <span className="th-scanline" aria-hidden="true" />
      </h1>
      <motion.p
        className="th-sub"
        initial={reduce ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, delay: 0.85 }}
      >
        B-lines + IVC to set target weight in children on hemodialysis
        <span className="th-chips">
          {['Baseline', 'Matched-pair allocation', 'Day 1 · 15 · 30 · 45 · 60'].map((c, i) => (
            <motion.span
              key={c}
              className="th-chip"
              initial={reduce ? false : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.4, delay: 1.05 + i * 0.12 }}
            >
              {c}
            </motion.span>
          ))}
        </span>
      </motion.p>
    </div>
  )
}
