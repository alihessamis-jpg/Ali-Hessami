import { animate, motion, useMotionValue, useTransform, type PanInfo } from 'framer-motion'
import type { CSSProperties, MouseEvent, ReactNode } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'
import { SWIPE_DISTANCE, swipeDirection } from '../../lib/swipe'

/**
 * The face of a review card, with phone/iPad gestures:
 * - before the answer is shown, a tap on the card shows it;
 * - once shown, swipe right = Good (the card flies off), swipe left = Again
 *   (springs back and opens the «why did you miss it» picker).
 * The grade buttons and keyboard shortcuts keep working as before.
 */
export function SwipeFace({
  className,
  style,
  swipeEnabled,
  onTapReveal,
  onGood,
  onAgain,
  children,
}: {
  className: string
  style?: CSSProperties
  swipeEnabled: boolean
  onTapReveal?: () => void
  onGood: () => void
  onAgain: () => void
  children: ReactNode
}) {
  const reduced = usePrefersReducedMotion()
  const x = useMotionValue(0)
  const rotate = useTransform(x, [-240, 0, 240], reduced ? [0, 0, 0] : [-7, 0, 7])
  const goodOpacity = useTransform(x, [20, SWIPE_DISTANCE], [0, 1])
  const againOpacity = useTransform(x, [-SWIPE_DISTANCE, -20], [1, 0])

  function onDragEnd(_: unknown, info: PanInfo) {
    const dir = swipeDirection(info.offset.x, info.velocity.x)
    if (dir === 1) {
      onGood()
      void animate(x, window.innerWidth, reduced ? { duration: 0 } : { type: 'tween', ease: [0.32, 0.72, 0, 1], duration: 0.24 })
      return
    }
    void animate(x, 0, { type: 'spring', stiffness: 520, damping: 38 })
    if (dir === -1) onAgain()
  }

  function onClick(e: MouseEvent<HTMLDivElement>) {
    if (!onTapReveal) return
    // links / buttons / file inputs inside the card keep their own taps
    if ((e.target as HTMLElement).closest('a, button, input, label, img')) return
    onTapReveal()
  }

  return (
    <motion.div
      className={swipeEnabled ? `${className} swipe-on` : className}
      style={{ ...style, x, rotate }}
      drag={swipeEnabled ? 'x' : false}
      dragDirectionLock
      dragMomentum={false}
      onDragEnd={onDragEnd}
      onClick={onClick}
    >
      {swipeEnabled && (
        <>
          <motion.span className="swipe-badge good" style={{ opacity: goodOpacity }} aria-hidden="true">
            Good ✓
          </motion.span>
          <motion.span className="swipe-badge again" style={{ opacity: againOpacity }} aria-hidden="true">
            ↺ Again
          </motion.span>
        </>
      )}
      {children}
    </motion.div>
  )
}
