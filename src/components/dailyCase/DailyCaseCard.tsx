import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ensureTodayCase, isCaseWaiting, listCaseAttempts, listDailyCases, requestCase, retryTodayCase, waitForCase } from '../../lib/api/dailyCases'
import { caseStatus, caseStreak, CATEGORY_LABEL, quotaBlockedMessage, quotaBlockedUntil, readableCaseError, tehranClock, tehranToday } from '../../lib/dailyCase'
import { describeError } from '../../lib/debugError'
import { toPersianDigits } from '../../lib/shamsi'
import { DifficultyPill } from './CaseParts'
import type { CaseAttempt, DailyCase } from '../../types/dailyCase'

/**
 * Today → «کیس روز». Shows today's case (made by the 03:00 Tehran cron; if
 * it isn't there yet it is requested now), its status/score and the streak.
 * The title never names the diagnosis.
 */
export function DailyCaseCard() {
  const navigate = useNavigate()
  const today = tehranToday()
  const [c, setC] = useState<DailyCase | null>(null)
  const [attempts, setAttempts] = useState<CaseAttempt[]>([])
  const [streak, setStreak] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Follows a generating case until it is ready, failed, or waiting out a
  // provider error (then the card says when the server will try again).
  async function follow(row: DailyCase, isCancelled: () => boolean) {
    let done = await waitForCase(row.id, (x) => !isCancelled() && setC(x))
    // Still 'generating' and not waiting: the pipeline died (the edge worker
    // was reaped mid-phase). Ask for today's case again — the server fails
    // the stale row and starts over — and follow the new one.
    if (!isCancelled() && done.status === 'generating' && !isCaseWaiting(done)) {
      const fresh = await ensureTodayCase(today)
      if (isCancelled()) return
      if (fresh && fresh.id !== done.id) {
        setC(fresh)
        setAttempts([])
        done = fresh.status === 'generating' ? await waitForCase(fresh.id, (x) => !isCancelled() && setC(x)) : fresh
      }
    }
    if (!isCancelled()) setC(done)
  }

  useEffect(() => {
    let cancelled = false
    const isCancelled = () => cancelled
    ;(async () => {
      try {
        const [all, allAttempts] = await Promise.all([listDailyCases(), listCaseAttempts()])
        if (cancelled) return
        const dailyById = new Map(all.filter((x) => x.kind === 'daily').map((x) => [x.id, x.caseDate]))
        setStreak(caseStreak(allAttempts.filter((a) => a.completedAt && dailyById.has(a.caseId)).map((a) => dailyById.get(a.caseId)!), today))
        const row = await ensureTodayCase(today)
        if (cancelled) return
        setC(row)
        if (row) setAttempts(allAttempts.filter((a) => a.caseId === row!.id))
        if (row?.status === 'generating' && !isCaseWaiting(row)) await follow(row, isCancelled)
      } catch (e) {
        if (!cancelled) setError(describeError(e))
      }
    })()
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow() only reads `today`
  }, [today])

  async function rebuild() {
    setBusy(true)
    setError(null)
    try {
      const row = await retryTodayCase()
      setC(row)
      setAttempts([])
      if (row?.status === 'generating') await follow(row, () => false)
    } catch (e) {
      setError(describeError(e))
    } finally {
      setBusy(false)
    }
  }

  async function newCase() {
    setBusy(true)
    setError(null)
    try {
      const { caseId } = await requestCase('manual')
      navigate(`/daily-case/${caseId}`)
    } catch (e) {
      setError(describeError(e))
      setBusy(false)
    }
  }

  const { status, score } = caseStatus(attempts)
  const waiting = isCaseWaiting(c)
  // the last failure was the spent daily quota: rebuilding now would only fail again
  const quotaUntil = quotaBlockedUntil(c)
  const statusLabel =
    c?.status === 'generating'
      ? waiting
        ? 'در انتظار تلاش دوباره'
        : 'در حال ساخت…'
      : c?.status === 'failed'
        ? 'ساخت ناموفق'
        : status === 'done'
          ? `تمام‌شده · نمره ${toPersianDigits(score ?? 0)}`
          : status === 'in-progress'
            ? 'در حال حل'
            : 'شروع‌نشده'

  return (
    <section className="np-card np-fade dc-today" style={{ animationDelay: '0.07s' }} dir="rtl">
      <div className="np-head">
        <div className="np-head-l">
          <span className="np-ic" aria-hidden="true">
            ⚕
          </span>
          <h2 className="np-fa">Daily Case Challenge · کیس روز</h2>
        </div>
        {streak > 0 && (
          <span className="np-pill np-fa" style={{ color: '#a3222f', background: '#fde4e6' }} title="روزهای متوالی">
            🔥 {toPersianDigits(streak)} روز
          </span>
        )}
      </div>

      {!c && !error && <p className="np-small np-fa">در حال آماده‌سازی کیس امروز…</p>}
      {c?.status === 'failed' ? (
        <div className="dc-today-fail" role="status">
          <b className="np-fa">کیس امروز ساخته نشد</b>
          <p className="np-small np-fa">{quotaUntil ? quotaBlockedMessage(quotaUntil) : readableCaseError(c.error)}</p>
          {c.error && (
            <details className="np-small">
              <summary className="np-fa">جزئیات فنی</summary>
              <code dir="auto">{c.error}</code>
            </details>
          )}
        </div>
      ) : (
        c && (
          <Link to={`/daily-case/${c.id}`} className="dc-today-body">
            <b className="np-fa" dir="auto">
              {c.status === 'ready' ? c.title : 'کیس امروز از منابع کتابخانه ساخته می‌شود'}
            </b>
            <div className="dc-meta np-fa">
              <span className="dc-chip">{CATEGORY_LABEL[c.topicCategory ?? ''] ?? c.topicCategory ?? '—'}</span>
              <DifficultyPill d={c.difficulty} />
              <span className={`dc-chip dc-st-${c.status === 'ready' ? status : c.status}`}>{statusLabel}</span>
            </div>
            {waiting && (
              <p className="np-small np-fa">
                {readableCaseError(c.error)} تلاش بعدی حدود ساعت {tehranClock(c.nextAttemptAt!)}.
              </p>
            )}
          </Link>
        )
      )}
      {error && <p className="form-error np-fa">{error}</p>}

      <div className="dc-today-actions np-fa">
        {c?.status === 'ready' && (
          <Link to={`/daily-case/${c.id}`} className="np-btn sm">
            {status === 'done' ? 'مرور کیس' : status === 'in-progress' ? 'ادامه' : 'شروع'}
          </Link>
        )}
        {c?.status === 'failed' && (
          <button
            type="button"
            className="np-btn sm"
            onClick={() => void rebuild()}
            disabled={busy || !!quotaUntil}
            title={quotaUntil ? quotaBlockedMessage(quotaUntil) : undefined}
          >
            {busy ? '…' : 'ساخت دوباره'}
          </button>
        )}
        <Link to="/daily-case" className="np-btn ghost sm">
          آرشیو
        </Link>
        <button type="button" className="np-btn ghost sm" onClick={() => void newCase()} disabled={busy}>
          {busy ? '…' : '+ کیس جدید'}
        </button>
      </div>
    </section>
  )
}
