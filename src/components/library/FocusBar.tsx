import { useEffect, useRef, useState } from 'react'
import { blockProgress, blocksDone, formatFocusTime, FOCUS_BLOCK_MIN } from '../../lib/focusTimer'
import { toPersianDigits } from '../../lib/shamsi'

/**
 * Reader «حالت تمرکز»: while it is mounted, the app chrome and the chapter's
 * header / TOC are hidden (html.focus-reading, see index.css) and only the
 * text stays. A small floating bar shows the session time (counting only
 * while the page is visible), text size and the exit. After every 25
 * minutes a gentle break note appears once. Esc also exits.
 */
export function FocusBar({
  onExit,
  onSmaller,
  onLarger,
  canSmaller,
  canLarger,
}: {
  onExit: () => void
  onSmaller: () => void
  onLarger: () => void
  canSmaller: boolean
  canLarger: boolean
}) {
  const [seconds, setSeconds] = useState(0)
  const [breakNote, setBreakNote] = useState(false)
  const shownBlocks = useRef(0)

  useEffect(() => {
    const root = document.documentElement
    root.classList.add('focus-reading')
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onExit()
    window.addEventListener('keydown', onKey)
    return () => {
      root.classList.remove('focus-reading')
      window.removeEventListener('keydown', onKey)
    }
  }, [onExit])

  useEffect(() => {
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') setSeconds((s) => s + 1)
    }, 1000)
    return () => window.clearInterval(t)
  }, [])

  useEffect(() => {
    const n = blocksDone(seconds)
    if (n > shownBlocks.current) {
      shownBlocks.current = n
      setBreakNote(true)
    }
  }, [seconds])

  const p = blockProgress(seconds)
  const C = 2 * Math.PI * 9

  return (
    <>
      {breakNote && (
        <div className="fb-note np-fa" dir="rtl" role="status">
          <span>
            {toPersianDigits(FOCUS_BLOCK_MIN * blocksDone(seconds))} دقیقه تمرکز 🌿 یک استراحت کوتاه ۵ دقیقه‌ای؟
          </span>
          <button type="button" onClick={() => setBreakNote(false)}>
            ادامه
          </button>
        </div>
      )}
      <div className="fb-bar np-fa" dir="rtl" role="toolbar" aria-label="حالت تمرکز">
        <span className="fb-time" aria-label={`زمان تمرکز ${formatFocusTime(seconds)}`}>
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <circle cx="11" cy="11" r="9" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2.5" />
            <circle
              cx="11"
              cy="11"
              r="9"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={C}
              strokeDashoffset={C * (1 - p)}
              transform="rotate(-90 11 11)"
              className="fb-arc"
            />
          </svg>
          {formatFocusTime(seconds)}
        </span>
        <span className="fb-sep" aria-hidden="true" />
        <button type="button" onClick={onSmaller} disabled={!canSmaller} aria-label="متن کوچک‌تر">
          A−
        </button>
        <button type="button" onClick={onLarger} disabled={!canLarger} aria-label="متن بزرگ‌تر">
          A+
        </button>
        <span className="fb-sep" aria-hidden="true" />
        <button type="button" className="fb-exit" onClick={onExit}>
          خروج
        </button>
      </div>
    </>
  )
}
