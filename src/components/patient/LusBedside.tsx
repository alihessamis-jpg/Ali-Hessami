// Bedside pieces for the LUS thesis session wizard: step header with an
// animated progress ring, the 12-zone lung map, and the end-of-dialysis
// alarm card. Motion is skipped when the device asks for reduced motion.
import { useEffect, useState } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import type { LusZoneScores } from '../../types/domain'
import { ALARM_LEAD_MIN, POST_HD_WINDOW_MIN, addMinutes, buildRescanIcs, hdEndTime, hhmm } from '../../lib/lusSchedule'

export interface WizardStep {
  title: string
  subtitle: string
  done: boolean
}

export function LusStepHeader({
  steps,
  current,
  onJump,
}: {
  steps: WizardStep[]
  current: number
  onJump: (i: number) => void
}) {
  const reduce = useReducedMotion()
  const doneCount = steps.filter((s) => s.done).length
  const r = 22
  const c = 2 * Math.PI * r
  const frac = steps.length ? doneCount / steps.length : 0
  return (
    <div className="lusw-header" dir="rtl">
      <div className="lusw-header-top">
        <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden="true">
          <circle cx="28" cy="28" r={r} fill="none" stroke="#e6ebf2" strokeWidth="6" />
          <motion.circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            stroke="#111"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={c}
            initial={false}
            animate={{ strokeDashoffset: c * (1 - frac) }}
            transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 90, damping: 18 }}
            transform="rotate(-90 28 28)"
          />
          <text x="28" y="33" textAnchor="middle" fontSize="14" fontWeight="700" fill="#111">
            {current + 1}/{steps.length}
          </text>
        </svg>
        <div className="lusw-header-text">
          <motion.strong
            key={current}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
          >
            {steps[current].title}
          </motion.strong>
          <span>{steps[current].subtitle}</span>
        </div>
      </div>
      <div className="lusw-dots" role="tablist" aria-label="مراحل">
        {steps.map((s, i) => (
          <button
            key={s.title}
            type="button"
            role="tab"
            aria-selected={i === current}
            className={`lusw-dot${i === current ? ' lusw-dot--on' : ''}${s.done ? ' lusw-dot--done' : ''}${i === current + 1 ? ' lusw-dot--next' : ''}`}
            onClick={() => onJump(i)}
          >
            {s.done ? '✓' : i + 1}
            <span>{s.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

const ZONE_FILL = ['#d9f2e3', '#fde7b0', '#f9b97a', '#ef6b5b']
const EMPTY_FILL = '#eef1f6'

/**
 * Schematic map of the 12 zones (6 per hemithorax, numbered as in the form).
 * Tapping a zone cycles its score 0 → 1 → 2 → 3 → 0; colour shows the score.
 */
export function LusLungMap({
  zones,
  onChange,
}: {
  zones: LusZoneScores
  onChange: (key: keyof LusZoneScores, value: number) => void
}) {
  const reduce = useReducedMotion()
  const cell = (side: 'r' | 'l', n: number, x: number, y: number) => {
    const key = `${side}${n}` as keyof LusZoneScores
    const v = zones[key]
    return (
      <g key={key} onClick={() => onChange(key, v == null ? 0 : (v + 1) % 4)} style={{ cursor: 'pointer' }}>
        <motion.rect
          x={x}
          y={y}
          width={52}
          height={40}
          rx={8}
          stroke="#fff"
          strokeWidth={3}
          initial={false}
          animate={{ fill: v == null ? EMPTY_FILL : ZONE_FILL[v], scale: 1 }}
          whileTap={reduce ? undefined : { scale: 0.92 }}
          transition={{ duration: reduce ? 0 : 0.25 }}
          style={{ transformOrigin: `${x + 26}px ${y + 20}px` }}
        />
        <text x={x + 26} y={y + 17} textAnchor="middle" fontSize="10" fill="#52627a">
          {side.toUpperCase()}
          {n}
        </text>
        <text x={x + 26} y={y + 33} textAnchor="middle" fontSize="15" fontWeight="700" fill="#111">
          {v == null ? '·' : v}
        </text>
      </g>
    )
  }
  // Right lung is drawn on the viewer's left, as on a chest image.
  return (
    <svg className="lusw-lungmap" viewBox="0 0 260 150" role="img" aria-label="LUS zone map">
      <path d="M118 8 C70 4 18 30 14 140 L118 140 Z" fill="#f6f8fb" />
      <path d="M142 8 C190 4 242 30 246 140 L142 140 Z" fill="#f6f8fb" />
      {[1, 2, 3, 4, 5, 6].map((n, i) => cell('r', n, i % 2 === 0 ? 62 : 8, 12 + Math.floor(i / 2) * 44))}
      {[1, 2, 3, 4, 5, 6].map((n, i) => cell('l', n, i % 2 === 0 ? 146 : 200, 12 + Math.floor(i / 2) * 44))}
      <text x="65" y="148" textAnchor="middle" fontSize="9" fill="#52627a">Right</text>
      <text x="195" y="148" textAnchor="middle" fontSize="9" fill="#52627a">Left</text>
    </svg>
  )
}

function downloadIcs(text: string, filename: string) {
  const blob = new Blob([text], { type: 'text/calendar;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/**
 * Start time + duration → when dialysis ends and the post-HD scan window
 * closes, a live countdown, an .ics alarm for the phone's Calendar, and an
 * in-app reminder while Nephron stays open.
 */
export function HdRescanTimer({
  sessionDate,
  startTime,
  onStartTime,
  durationHours,
  onDuration,
  label,
}: {
  sessionDate: string
  startTime: string
  onStartTime: (v: string) => void
  durationHours: string
  onDuration: (v: string) => void
  label: string
}) {
  const reduce = useReducedMotion()
  const [now, setNow] = useState(() => new Date())
  const [inApp, setInApp] = useState(false)
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 20_000)
    return () => window.clearInterval(t)
  }, [])
  const end = hdEndTime(sessionDate, startTime, durationHours === '' ? null : Number(durationHours))
  const windowEnd = end ? addMinutes(end, POST_HD_WINDOW_MIN) : null
  const minsToEnd = end ? Math.round((end.getTime() - now.getTime()) / 60_000) : null
  const inWindow = end && windowEnd ? now >= end && now <= windowEnd : false

  useEffect(() => {
    if (!inApp || !end) return
    const ms = addMinutes(end, -ALARM_LEAD_MIN).getTime() - Date.now()
    if (ms <= 0) return
    const t = window.setTimeout(() => {
      try {
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification('Post-HD LUS', { body: `${label}: dialysis ends at ${hhmm(end)}` })
        }
      } catch {
        /* ignore */
      }
      navigator.vibrate?.([300, 150, 300])
    }, ms)
    return () => window.clearTimeout(t)
  }, [inApp, end, label])

  async function enableInApp() {
    try {
      if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission()
    } catch {
      /* ignore */
    }
    setInApp(true)
  }

  return (
    <div className="dash-card lusw-timer" dir="rtl">
      <div className="dash-card-header">
        <h3 className="dash-card-title">⏰ آلارم پایان دیالیز و سونوگرافی بعد از دیالیز</h3>
      </div>
      <div className="field-grid">
        <label>
          ساعت شروع دیالیز
          <input type="time" value={startTime} onChange={(e) => onStartTime(e.target.value)} />
        </label>
        <label>
          مدت دیالیز (ساعت)
          <input type="number" inputMode="decimal" step="0.25" value={durationHours} onChange={(e) => onDuration(e.target.value)} />
        </label>
      </div>
      {end && windowEnd ? (
        <>
          <div className="lusw-timer-row">
            <div>
              <span>پایان دیالیز</span>
              <strong dir="ltr">{hhmm(end)}</strong>
            </div>
            <div>
              <span>بازه‌ی سونوی بعد از دیالیز</span>
              <strong dir="ltr">
                {hhmm(end)}–{hhmm(windowEnd)}
              </strong>
            </div>
            <div>
              <span>{inWindow ? 'الان وقت سونوگرافی است' : minsToEnd != null && minsToEnd > 0 ? 'مانده تا پایان' : 'وضعیت'}</span>
              <motion.strong
                animate={inWindow && !reduce ? { scale: [1, 1.08, 1] } : { scale: 1 }}
                transition={inWindow && !reduce ? { repeat: Infinity, duration: 1.4 } : { duration: 0 }}
                className={inWindow ? 'lusw-now' : ''}
              >
                {inWindow
                  ? 'برو بالای سر بیمار'
                  : minsToEnd != null && minsToEnd > 0
                    ? `${Math.floor(minsToEnd / 60)}h ${minsToEnd % 60}m`
                    : 'بازه گذشته'}
              </motion.strong>
            </div>
          </div>
          <div className="form-actions">
            <button
              type="button"
              onClick={() => downloadIcs(buildRescanIcs(label, end), `post-hd-lus-${sessionDate}-${hhmm(end).replace(':', '')}.ics`)}
            >
              افزودن آلارم به تقویم گوشی
            </button>
            <button type="button" className="button-secondary" onClick={() => void enableInApp()} disabled={inApp}>
              {inApp ? 'یادآور داخل اپ فعال است' : 'یادآور داخل اپ'}
            </button>
          </div>
          <p className="patient-meta">
            آلارم تقویم {ALARM_LEAD_MIN} دقیقه قبل و لحظه‌ی پایان دیالیز زنگ می‌زند، حتی اگر اپ بسته باشد. یادآور داخل اپ فقط وقتی Nephron باز
            است کار می‌کند.
          </p>
        </>
      ) : (
        <p className="patient-meta">ساعت شروع و مدت دیالیز را وارد کن تا زمان سونوگرافی بعد از دیالیز حساب شود.</p>
      )}
    </div>
  )
}
