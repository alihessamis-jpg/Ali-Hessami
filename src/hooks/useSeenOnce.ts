import { useInView } from 'framer-motion'
import { useRef } from 'react'

/** True once the element has entered the viewport — for starting a chart or reveal animation. */
export function useSeenOnce<T extends Element>() {
  const ref = useRef<T>(null)
  const seen = useInView(ref, { once: true, margin: '0px 0px -15% 0px' })
  return [ref, seen] as const
}
