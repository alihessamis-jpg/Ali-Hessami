import { useEffect, useRef } from 'react'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'

const BARS = 28

/**
 * Live waveform. `mode="mic"` follows the real microphone level from
 * `getLevel`; `mode="speak"` draws a soft synthetic wave while text-to-speech
 * is talking (the browser gives no audio data for speech synthesis).
 * Bars are updated straight on the DOM in requestAnimationFrame — no re-renders.
 */
export function VoiceWave({ mode, getLevel, color = 'currentColor', label }: { mode: 'mic' | 'speak'; getLevel?: () => number; color?: string; label?: string }) {
  const reduced = usePrefersReducedMotion()
  const barsRef = useRef<HTMLSpanElement[]>([])
  useEffect(() => {
    const hist = new Array(BARS).fill(0.08)
    let raf = 0
    let t = 0
    let lastPush = 0
    const tick = (now: number) => {
      t = now / 1000
      if (now - lastPush > 55) {
        lastPush = now
        let v: number
        if (mode === 'mic') v = Math.max(0.06, getLevel?.() ?? 0)
        else v = 0.25 + 0.35 * Math.abs(Math.sin(t * 5.3)) * (0.6 + 0.4 * Math.sin(t * 1.7)) + Math.random() * 0.15
        hist.shift()
        hist.push(Math.min(1, v))
      }
      barsRef.current.forEach((el, i) => {
        if (el) el.style.transform = `scaleY(${reduced ? 0.35 : hist[i]})`
      })
      if (!reduced) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [mode, getLevel, reduced])

  return (
    <div className={`vw vw-${mode}`} role="status" aria-label={label} style={{ color }}>
      {Array.from({ length: BARS }).map((_, i) => (
        <span key={i} ref={(el) => void (el && (barsRef.current[i] = el))} className="vw-bar" />
      ))}
    </div>
  )
}
