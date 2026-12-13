import { MotionConfig } from 'framer-motion'
import type { ReactNode } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'

/**
 * Makes every framer-motion animation in the app honor reduced motion —
 * the OS setting and the in-app Settings → Animations switch alike.
 * Transforms are dropped, opacity fades stay (framer's "always" mode).
 */
export function MotionRoot({ children }: { children: ReactNode }) {
  const reduced = usePrefersReducedMotion()
  return <MotionConfig reducedMotion={reduced ? 'always' : 'never'}>{children}</MotionConfig>
}
