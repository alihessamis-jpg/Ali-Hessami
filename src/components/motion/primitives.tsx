import { animate, motion, useInView, useMotionValue, useTransform } from 'framer-motion'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'
import { toPersianDigits } from '../../lib/shamsi'

/** Shared curves/durations so motion feels like one system across the app. */
export const EASE_OUT = [0.22, 1, 0.36, 1] as const
export const SPRING_SNAPPY = { type: 'spring', stiffness: 520, damping: 30 } as const
export const SPRING_SOFT = { type: 'spring', stiffness: 260, damping: 28 } as const

/** A number that counts from its previous value to the new one (Persian digits). */
export function CountUp({ value, duration = 0.7, suffix = '' }: { value: number; duration?: number; suffix?: string }) {
  const reduced = usePrefersReducedMotion()
  const [shown, setShown] = useState(value)
  const from = useRef(value)
  useEffect(() => {
    if (reduced) {
      setShown(value)
      from.current = value
      return
    }
    const controls = animate(from.current, value, {
      duration,
      ease: EASE_OUT,
      onUpdate: (v) => setShown(Math.round(v)),
    })
    from.current = value
    return () => controls.stop()
  }, [value, duration, reduced])
  return (
    <>
      {toPersianDigits(shown)}
      {suffix}
    </>
  )
}

/**
 * Circular progress that sweeps to `percent`. Turns green and gives one soft
 * pulse when it reaches 100. Children render in the center.
 */
export function ProgressRing({
  percent,
  size = 72,
  stroke = 7,
  color = '#111827',
  doneColor = '#0B8A5F',
  track = '#EEF0F3',
  children,
  label,
}: {
  percent: number
  size?: number
  stroke?: number
  color?: string
  doneColor?: string
  track?: string
  children?: ReactNode
  label?: string
}) {
  const r = (size - stroke) / 2
  const p = Math.max(0, Math.min(100, percent))
  const done = p >= 100
  return (
    <motion.div
      className="mo-ring"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label}
      animate={done ? { scale: [1, 1.08, 1] } : { scale: 1 }}
      transition={{ duration: 0.5, ease: EASE_OUT }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} stroke={track} strokeWidth={stroke} fill="none" />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: p / 100, stroke: done ? doneColor : color }}
          transition={{ pathLength: { duration: 0.9, ease: EASE_OUT }, stroke: { duration: 0.3 } }}
          style={{ opacity: p === 0 ? 0 : 1 }}
        />
      </svg>
      <div className="mo-ring-center">{children}</div>
    </motion.div>
  )
}

/** A check mark that draws itself in. */
export function DrawCheck({ size = 18, color = 'currentColor', delay = 0 }: { size?: number; color?: string; delay?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <motion.path
        d="M5 12.5l4.2 4.2L19 7"
        fill="none"
        stroke={color}
        strokeWidth={3}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.32, ease: EASE_OUT, delay }}
      />
    </svg>
  )
}

/**
 * Text that appears word by word (for short lines like a beyt).
 * Words keep their natural order so RTL/LTR flow is untouched.
 */
export function WordReveal({
  text,
  delay = 0,
  step = 0.07,
  className,
  dir = 'rtl',
}: {
  text: string
  delay?: number
  step?: number
  className?: string
  /** words are inline-blocks (bidi-neutral), so the run needs an explicit direction */
  dir?: 'rtl' | 'ltr'
}) {
  const words = text.split(/(\s+)/)
  let n = 0
  return (
    <span className={className} dir={dir}>
      {words.map((w, i) => {
        if (/^\s+$/.test(w)) return w
        const d = delay + n++ * step
        return (
          <motion.span
            key={i}
            className="mo-word"
            initial={{ opacity: 0, y: 6, filter: 'blur(3px)' }}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            transition={{ duration: 0.45, ease: EASE_OUT, delay: d }}
          >
            {w}
          </motion.span>
        )
      })}
    </span>
  )
}

/** Fade/slide a block in the first time it scrolls into view. */
export function Reveal({ children, delay = 0, y = 12, className }: { children: ReactNode; delay?: number; y?: number; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  return (
    <motion.div
      ref={ref}
      className={className}
      initial={{ opacity: 0, y }}
      animate={inView ? { opacity: 1, y: 0 } : undefined}
      transition={{ duration: 0.45, ease: EASE_OUT, delay }}
    >
      {children}
    </motion.div>
  )
}

/** Progress bar whose fill springs to a width; exported for lists/cards. */
export function SpringBar({ percent, color = '#0B8A5F', height = 8 }: { percent: number; color?: string; height?: number }) {
  const mv = useMotionValue(0)
  const width = useTransform(mv, (v) => `${v}%`)
  useEffect(() => {
    const c = animate(mv, Math.max(0, Math.min(100, percent)), { duration: 0.8, ease: EASE_OUT })
    return () => c.stop()
  }, [percent, mv])
  return (
    <div className="mo-bar" style={{ height }}>
      <motion.div className="mo-bar-fill" style={{ width, background: color }} />
    </div>
  )
}
