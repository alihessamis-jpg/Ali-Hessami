import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { CountUp, DrawCheck, EASE_OUT, ProgressRing, SPRING_SNAPPY } from './motion/primitives'
import { useSeenOnce } from '../hooks/useSeenOnce'
import { Bar, BarChart, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { getCaseForDate } from '../lib/api/dailyCases'
import { loadPlanData, setPlanCheck, snapshotAutoDone, type PlanData } from '../lib/api/studyPlan'
import {
  autoDone,
  dayStatus,
  isFriday,
  lastSevenDays,
  minimumStreak,
  pickFocusChapter,
  PLAN_START,
  targetsForWeek,
  weekdayOf,
  weekIndexFor,
  type DayStatus,
  type StepKey,
} from '../lib/studyPlan'
import { addDaysIso } from '../lib/dailyVerse'
import { describeError } from '../lib/debugError'
import { toPersianDigits, toShamsi } from '../lib/shamsi'
import type { LibraryCard } from '../types/domain'

const WEEKDAY_FA = ['یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه', 'شنبه']
const fa = toPersianDigits

interface Props {
  today: string
  libraryCards: LibraryCard[]
  /** due library cards right now (after the daily cap) */
  dueCardsNow: number
  /** today's plan progress, reported once the plan has loaded and whenever it changes */
  onProgress?: (p: { percent: number; doneCount: number; total: number }) => void
}

export function StudyPlanCard({ today, libraryCards, dueCardsNow, onProgress }: Props) {
  const [data, setData] = useState<PlanData | null>(null)
  const [caseId, setCaseId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<StepKey | null>(null)
  const [note, setNote] = useState<string | null>(null)

  const fromDay = useMemo(() => {
    const weekAgo = addDaysIso(today, -6)
    return weekAgo > PLAN_START ? weekAgo : PLAN_START
  }, [today])

  const reload = useCallback(() => {
    loadPlanData(fromDay, libraryCards)
      .then(setData)
      .catch((e) => setError(`برنامه بارگذاری نشد — ${describeError(e)}`))
  }, [fromDay, libraryCards])

  useEffect(reload, [reload])
  // coming back to the app (or this tab) after doing a task elsewhere: refresh so the ring fills by itself
  useEffect(() => {
    const onBack = () => {
      if (document.visibilityState === 'visible') reload()
    }
    document.addEventListener('visibilitychange', onBack)
    window.addEventListener('focus', onBack)
    return () => {
      document.removeEventListener('visibilitychange', onBack)
      window.removeEventListener('focus', onBack)
    }
  }, [reload])
  useEffect(() => {
    getCaseForDate(today)
      .then((c) => setCaseId(c?.id ?? null))
      .catch(() => undefined)
  }, [today])

  const weekIndex = weekIndexFor(today)
  const targets = useMemo(() => targetsForWeek(weekIndex), [weekIndex])

  const focus = useMemo(
    () => (data ? pickFocusChapter(data.questionsByChapter, data.attempts, today) : null),
    [data, today]
  )

  const statusFor = useCallback(
    (day: string): DayStatus => {
      const act = data?.activity.get(day) ?? { caseDone: false, pages: 0, questions: 0, cardsReviewed: 0 }
      const auto = autoDone(act, targetsForWeek(weekIndexFor(day)), day === today ? dueCardsNow : null)
      const storedRows = data?.stored.get(day) ?? {}
      const stored: Partial<Record<StepKey, boolean>> = {}
      for (const [k, v] of Object.entries(storedRows)) {
        // A stored tick (manual or auto snapshot) adds a tick. A manual
        // *untick* no longer blocks auto-detection: doing the task later
        // that day must still fill the step (and the ring) by itself.
        if (v.done) stored[k as StepKey] = true
      }
      return dayStatus(day, auto, stored)
    },
    [data, today, dueCardsNow]
  )

  const todayStatus = statusFor(today)
  const todayAct = useMemo(
    () => data?.activity.get(today) ?? { caseDone: false, pages: 0, questions: 0, cardsReviewed: 0 },
    [data, today]
  )

  useEffect(() => {
    if (data) onProgress?.({ percent: todayStatus.percent, doneCount: todayStatus.doneCount, total: todayStatus.total })
  }, [data, todayStatus.percent, todayStatus.doneCount, todayStatus.total, onProgress])

  // keep today's auto-detected ticks so the weekly chart remembers them
  const snapshotted = useRef(new Set<string>())
  useEffect(() => {
    if (!data) return
    const auto = autoDone(todayAct, targets, dueCardsNow)
    const stored = data.stored.get(today) ?? {}
    const toSave = (Object.keys(auto) as StepKey[]).filter((k) => auto[k] && !stored[k] && !snapshotted.current.has(`${today}:${k}`))
    if (!toSave.length) return
    for (const k of toSave) snapshotted.current.add(`${today}:${k}`)
    snapshotAutoDone(today, toSave).catch(() => undefined)
  }, [data, todayAct, targets, dueCardsNow, today])

  async function toggle(step: StepKey) {
    const autoNow = autoDone(todayAct, targets, dueCardsNow)[step]
    if (todayStatus.done[step] && autoNow) {
      setNote('این مرحله از فعالیت امروزت خودکار تشخیص داده شده و تیکش برداشته نمی‌شود.')
      window.setTimeout(() => setNote(null), 3500)
      return
    }
    setSaving(step)
    try {
      await setPlanCheck(today, step, !todayStatus.done[step])
      reload()
    } catch (e) {
      setError(`ذخیره نشد — ${describeError(e)}`)
    } finally {
      setSaving(null)
    }
  }

  const days = lastSevenDays(today)
  const week = days.map((d) => statusFor(d))
  const fullDays = week.filter((s) => s.percent === 100).length
  const avg = week.length ? Math.round(week.reduce((a, s) => a + s.percent, 0) / week.length) : 0
  const caseDays = new Set<string>()
  if (data) for (const [d, a] of data.activity) if (a.caseDone) caseDays.add(d)
  const streak = minimumStreak(caseDays, today)

  const focusLink = focus ? `/academy/reader/${focus.id}` : '/academy'
  const questionsLink = focus ? `/study?tab=boardQuestions&chapterId=${focus.id}` : '/study?tab=boardQuestions'

  const stepInfo: Record<StepKey, { title: string; detail: string; to: string; progress?: string }> = {
    case: {
      title: 'کیس روزانه',
      detail: 'اول از همه — حتی در روز شلوغ، حداقل همین یکی',
      to: caseId ? `/daily-case/${caseId}` : '/daily-case',
    },
    read: {
      title: `مطالعه: ${fa(targets.pages)} صفحه`,
      detail: focus ? `فصل ${focus.title}` : 'فصل این هفته',
      to: focusLink,
      progress: `${fa(Math.min(todayAct.pages, targets.pages))} / ${fa(targets.pages)} صفحه`,
    },
    questions: {
      title: `${fa(targets.questions)} سؤال بورد`,
      detail: focus ? `از همان فصل | ${fa(focus.answered)} از ${fa(focus.total)} سؤال فصل تا امروز` : 'از همان فصل',
      to: questionsLink,
      progress: `${fa(Math.min(todayAct.questions, targets.questions))} / ${fa(targets.questions)}`,
    },
    cards: {
      title: 'مرور کارت‌ها',
      detail: dueCardsNow === 0 ? 'کارت موعددار باقی نمانده' : `${fa(dueCardsNow)} کارت موعددار`,
      to: '/academy/review',
      progress: `${fa(Math.min(todayAct.cardsReviewed, targets.cards))} / ${fa(targets.cards)}`,
    },
    weekly: {
      title: 'مرور هفتگی (جمعه)',
      detail:
        (todayAct.weekWrong ?? 0) > 0
          ? `دوباره حل کردن سؤال‌های غلط این هفته (${fa(todayAct.weekWrong ?? 0)} سؤال) — خودکار تیک می‌خورد`
          : 'سؤال‌های غلط این هفته و شکاف‌های دانشی — ۲۰ دقیقه؛ آخرش «مرور هفتگی انجام شد» را بزن',
      to: '/academy/mistakes',
      progress:
        (todayAct.weekWrong ?? 0) > 0
          ? `${fa(Math.min(todayAct.weeklyRedo ?? 0, Math.min(5, todayAct.weekWrong ?? 0)))} / ${fa(Math.min(5, todayAct.weekWrong ?? 0))}`
          : undefined,
    },
  }

  const [chartRef, chartSeen] = useSeenOnce<HTMLDivElement>()
  const nextStep = todayStatus.steps.find((s) => !todayStatus.done[s])
  const chartData = week.map((s) => ({
    day: s.day,
    label: WEEKDAY_FA[weekdayOf(s.day)].slice(0, 2),
    percent: s.percent,
  }))

  return (
    <div className="np-card np-fade sp-card" dir="rtl">
      <div className="np-head">
        <div className="np-head-l">
          <span className="np-ic" aria-hidden="true">✓</span>
          <h2 className="np-fa">برنامه امروز</h2>
        </div>
        <span className="np-pill np-fa" style={{ color: '#0B6670', background: '#DDF3F1' }}>
          هفته {fa(weekIndex + 1)} | {WEEKDAY_FA[weekdayOf(today)]}
        </span>
      </div>

      <div className="sp-progress" aria-label={`${todayStatus.doneCount} از ${todayStatus.total} انجام شد`}>
        <ProgressRing percent={todayStatus.percent} size={64} stroke={7}>
          <span className="sp-ring-num np-fa">
            <CountUp value={todayStatus.percent} />٪
          </span>
        </ProgressRing>
        <div className="sp-progress-text">
          <b className="np-fa">
            <CountUp value={todayStatus.doneCount} /> از {fa(todayStatus.total)} مرحله
          </b>
          <span className="np-small np-fa">
            {todayStatus.percent === 100
              ? 'همه انجام شد'
              : nextStep
                ? `قدم بعدی: ${stepInfo[nextStep].title}`
                : ''}
          </span>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {note && <p className="np-small np-fa sp-note">{note}</p>}

      <ol className="sp-steps">
        {todayStatus.steps.map((step, i) => {
          const info = stepInfo[step]
          const done = todayStatus.done[step]
          const isNext = step === nextStep
          return (
            <motion.li
              key={step}
              className={`sp-step${done ? ' done' : ''}${isNext ? ' next' : ''}`}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: EASE_OUT, delay: i * 0.05 }}
            >
              {isNext && <motion.span layoutId="sp-next-ring" className="sp-next-ring" transition={SPRING_SNAPPY} aria-hidden="true" />}
              <motion.button
                type="button"
                className="sp-check"
                aria-pressed={done}
                aria-label={done ? 'برداشتن تیک' : 'تیک زدن'}
                disabled={saving === step}
                onClick={() => void toggle(step)}
                whileTap={{ scale: 0.86 }}
                animate={done ? { scale: [1, 1.18, 1] } : { scale: 1 }}
                transition={{ duration: 0.35, ease: EASE_OUT }}
              >
                <AnimatePresence mode="wait" initial={false}>
                  {done ? (
                    <motion.span key="ok" className="sp-check-ic" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                      <DrawCheck size={18} color="#fff" />
                    </motion.span>
                  ) : (
                    <motion.span key="n" initial={{ opacity: 0, scale: 0.6 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }}>
                      {fa(i + 1)}
                    </motion.span>
                  )}
                </AnimatePresence>
              </motion.button>
              <Link to={info.to} className="sp-body">
                <b className="np-fa">{info.title}</b>
                <span className="np-small np-fa" dir="auto">
                  {info.detail}
                </span>
                {info.progress && !done && <span className="sp-count np-fa">{info.progress}</span>}
              </Link>
              {isNext && (
                <Link to={info.to} className="sp-go np-fa">
                  برو ←
                </Link>
              )}
            </motion.li>
          )
        })}
      </ol>

      <AnimatePresence>
        {todayStatus.percent === 100 && (
          <motion.p
            className="sp-done np-fa"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.4, ease: EASE_OUT }}
          >
            برنامه امروز کامل شد 🌿 فردا همین مسیر.
          </motion.p>
        )}
      </AnimatePresence>

      <div className="sp-week">
        <div className="sp-week-head">
          <b className="np-fa">{isFriday(today) ? 'گزارش این هفته' : 'هفت روز اخیر'}</b>
          <span className="np-small np-fa">
            روز کامل: {fa(fullDays)}/{fa(week.length)} | میانگین {fa(avg)}٪ | زنجیره کیس: {fa(streak)} روز
          </span>
        </div>
        <div ref={chartRef} style={{ width: '100%', height: 140 }} dir="ltr">
          {chartSeen && (
          <ResponsiveContainer>
            <BarChart data={chartData} margin={{ top: 8, right: 4, left: -28, bottom: 0 }}>
              <XAxis dataKey="label" tick={{ fontSize: 11 }} axisLine={false} tickLine={false} reversed />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
              <Tooltip
                cursor={{ fill: 'rgba(0,0,0,.04)' }}
                labelFormatter={(_: string, p) => (p?.[0] ? toShamsi((p[0].payload as { day: string }).day) : '')}
                formatter={(v: number) => [`${fa(v)}٪`, 'انجام برنامه']}
              />
              <Bar dataKey="percent" radius={[6, 6, 0, 0]} minPointSize={3} animationBegin={120} animationDuration={800} animationEasing="ease-out">
                {chartData.map((d) => (
                  <Cell key={d.day} fill={d.percent === 100 ? '#0B8A5F' : d.percent > 0 ? '#E0A030' : '#D5D9E0'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  )
}
