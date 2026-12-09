// Today page: the hero ring shows how much of today's study plan is done,
// and a small celebration plays once on the day it reaches 100 %.

export const RING_CIRCUMFERENCE = 302 // 2π × r(48), rounded like the SVG's dasharray

/** stroke-dashoffset for a ring that is `percent` full (clamped to 0–100). */
export function ringOffset(percent: number, circumference = RING_CIRCUMFERENCE): number {
  const p = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0))
  return Math.round(circumference * (1 - p / 100) * 10) / 10
}

export const CELEBRATED_KEY = 'nephron.dayCelebrated'

/** Celebrate when today's plan is complete and today hasn't been celebrated yet. */
export function shouldCelebrate(percent: number, today: string, lastCelebrated: string | null): boolean {
  return percent >= 100 && lastCelebrated !== today
}
