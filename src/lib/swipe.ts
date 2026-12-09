// Swipe-to-grade on review cards: when a released drag counts as a swipe.

/** How far (px) or how fast (px/s) a drag must go to count as a swipe. */
export const SWIPE_DISTANCE = 110
export const SWIPE_VELOCITY = 650

/** Which way a released drag commits: 1 = right (Good), -1 = left (Again), 0 = spring back. */
export function swipeDirection(offsetX: number, velocityX: number): -1 | 0 | 1 {
  if (offsetX > SWIPE_DISTANCE || (velocityX > SWIPE_VELOCITY && offsetX > 30)) return 1
  if (offsetX < -SWIPE_DISTANCE || (velocityX < -SWIPE_VELOCITY && offsetX < -30)) return -1
  return 0
}
