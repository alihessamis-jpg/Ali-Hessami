// Reader «حالت تمرکز»: a quiet session timer. Time only counts while the
// page is visible; after FOCUS_BLOCK_MIN minutes a gentle break note shows once.

export const FOCUS_BLOCK_MIN = 25

/** «mm:ss» (or «h:mm:ss») in Persian digits. */
export function formatFocusTime(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const two = (n: number) => String(n).padStart(2, '0')
  const latin = h > 0 ? `${h}:${two(m)}:${two(sec)}` : `${two(m)}:${two(sec)}`
  return latin.replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)])
}

/** 0–1 progress through the current focus block (wraps every block). */
export function blockProgress(totalSeconds: number, blockMin = FOCUS_BLOCK_MIN): number {
  const block = blockMin * 60
  const s = Math.max(0, totalSeconds)
  return (s % block) / block
}

/** Number of completed focus blocks. */
export function blocksDone(totalSeconds: number, blockMin = FOCUS_BLOCK_MIN): number {
  return Math.floor(Math.max(0, totalSeconds) / (blockMin * 60))
}
