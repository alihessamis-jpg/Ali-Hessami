import { AnimatePresence, motion } from 'framer-motion'
import { useEffect } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'

const PIECES = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + (i % 2 ? 0.17 : 0)
  const dist = 90 + (i % 3) * 34
  return {
    x: Math.cos(angle) * dist,
    y: Math.sin(angle) * dist * 0.8 - 20,
    rot: (i % 2 ? 1 : -1) * (120 + i * 17),
    glyph: ['🌿', '✦', '🍃', '•'][i % 4],
    color: ['#0B8A5F', '#FFC46B', '#1E5BD8', '#E0A030'][i % 4],
    delay: (i % 6) * 0.02,
  }
})

/**
 * A short, quiet celebration when today's plan is complete: leaves and
 * sparks burst from the center, a message settles, everything fades out
 * by itself (or on tap). Reduced motion: the message only, no particles.
 */
export function DayCompleteBurst({ show, onDone }: { show: boolean; onDone: () => void }) {
  const reduced = usePrefersReducedMotion()
  useEffect(() => {
    if (!show) return
    const t = window.setTimeout(onDone, reduced ? 2600 : 3200)
    return () => window.clearTimeout(t)
  }, [show, onDone, reduced])

  return (
    <AnimatePresence>
      {show && (
        <motion.div
          className="dcb"
          role="status"
          aria-live="polite"
          onClick={onDone}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.35 } }}
        >
          {!reduced &&
            PIECES.map((p, i) => (
              <motion.span
                key={i}
                className="dcb-piece"
                style={{ color: p.color }}
                initial={{ x: 0, y: 0, scale: 0.4, opacity: 0, rotate: 0 }}
                animate={{ x: p.x, y: [0, p.y, p.y + 60], scale: 1, opacity: [0, 1, 0], rotate: p.rot }}
                transition={{ duration: 1.6, delay: p.delay, ease: [0.16, 1, 0.3, 1], times: [0, 0.45, 1] }}
                aria-hidden="true"
              >
                {p.glyph}
              </motion.span>
            ))}
          <motion.div
            className="dcb-card np-fa"
            dir="rtl"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 12 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
            transition={reduced ? { duration: 0.2 } : { type: 'spring', stiffness: 380, damping: 26, delay: 0.12 }}
          >
            <span className="dcb-emoji" aria-hidden="true">
              🌿
            </span>
            <b>برنامهٔ امروز کامل شد!</b>
            <span>آفرین دکتر — فردا همین مسیر.</span>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
