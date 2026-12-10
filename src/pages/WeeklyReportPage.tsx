import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAllLibraryCards, listAllLibraryChapters, listReadingLog } from '../lib/api/library'
import { listLibraryCardMistakes } from '../lib/api/libraryMistakes'
import { listBoardQuestionAttempts } from '../lib/api/boardQuestionAttempts'
import { listBoardQuestions } from '../lib/api/boardQuestions'
import { addDays, buildWeeklyReport, type WeeklyInputs, type WeekTotals } from '../lib/weeklyReport'
import { localIsoDate } from '../lib/dailyVerse'
import { toShamsi } from '../lib/shamsi'
import { describeError } from '../lib/debugError'
import type { LibraryChapter, MistakeReason } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'

const REASON_LABEL: Record<MistakeReason, string> = {
  knowledge_gap: "Didn't know it",
  misread: 'Misread the question',
  confused_similar: 'Confused with similar',
  guessed: 'Guessed',
}
const DAY_LABEL = ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']
const RATING_COLOR = { again: '#F08A80', hard: '#F5C26B', good: '#7FA8F0', easy: '#7CCB9D' } as const

function Delta({ now, before, unit = '' }: { now: number | null; before: number | null; unit?: string }) {
  if (now == null || before == null) return <span className="wr-delta">—</span>
  const d = now - before
  if (d === 0) return <span className="wr-delta">same as last week</span>
  return (
    <span className={d > 0 ? 'wr-delta up' : 'wr-delta down'}>
      {d > 0 ? '↑' : '↓'} {Math.abs(d)}
      {unit} vs last week
    </span>
  )
}

function Stat({ label, value, unit = '', now, before }: { label: string; value: string; unit?: string; now: number | null; before: number | null }) {
  return (
    <div className="wr-stat">
      <span className="wr-stat-label">{label}</span>
      <b>{value}</b>
      <Delta now={now} before={before} unit={unit} />
    </div>
  )
}

/**
 * Weekly study report: this week (Saturday → Friday) against the week
 * before — pages, card reviews, recall, mistakes, board questions — and what
 * is coming up next week. Built only from the app's own study records.
 */
export function WeeklyReportPage() {
  const [input, setInput] = useState<WeeklyInputs | null>(null)
  const [chapters, setChapters] = useState<LibraryChapter[]>([])
  const [error, setError] = useState<string | null>(null)
  const today = localIsoDate()
  const [anchor, setAnchor] = useState(today)

  useEffect(() => {
    let alive = true
    Promise.all([
      listReadingLog(400),
      listAllLibraryCards(),
      listLibraryCardMistakes().catch(() => []),
      listBoardQuestionAttempts().catch(() => []),
      listBoardQuestions().catch(() => []),
      listAllLibraryChapters().catch(() => [] as LibraryChapter[]),
    ])
      .then(([readingLog, cards, mistakes, attempts, questions, chs]) => {
        if (!alive) return
        setInput({ readingLog, cards, mistakes, attempts, questions })
        setChapters(chs)
      })
      .catch((e) => alive && setError(describeError(e)))
    return () => {
      alive = false
    }
  }, [])

  const report = useMemo(() => (input ? buildWeeklyReport(input, anchor) : null), [input, anchor])
  const chapterById = useMemo(() => new Map(chapters.map((c) => [c.id, c])), [chapters])
  const isCurrentWeek = report ? today >= report.start && today <= report.end : true

  if (error) return <p className="form-error">{error}</p>
  if (!report) return <NephronLoader />

  const t: WeekTotals = report.totals
  const p: WeekTotals = report.previous
  const maxReviews = Math.max(1, ...report.days.map((d) => d.reviews))
  const ratingTotal = t.reviews || 1
  const chapterLabel = (id: string) => {
    const c = chapterById.get(id)
    return c ? `Ch ${c.chapterNumber} · ${c.title}` : 'Chapter'
  }
  const nothing = t.pages === 0 && t.reviews === 0 && t.mistakes === 0 && t.questions === 0

  return (
    <div className="np-page wr-page">
      <header className="wr-top">
        <div>
          <h1>Weekly report</h1>
          <p dir="ltr">
            <bdi className="fa">{toShamsi(report.start)}</bdi> → <bdi className="fa">{toShamsi(report.end)}</bdi>
            {isCurrentWeek && <span className="wr-now">so far</span>}
          </p>
        </div>
        <div className="wr-nav">
          <button type="button" aria-label="Previous week" onClick={() => setAnchor(addDays(report.start, -7))}>
            ‹
          </button>
          <button type="button" aria-label="Next week" disabled={isCurrentWeek} onClick={() => setAnchor(addDays(report.start, 7))}>
            ›
          </button>
        </div>
      </header>

      <div className="wr-stats">
        <Stat label="Pages read" value={String(t.pages)} now={t.pages} before={p.pages} />
        <Stat label="Card reviews" value={String(t.reviews)} now={t.reviews} before={p.reviews} />
        <Stat label="Recall" value={t.recall == null ? '—' : `${t.recall}%`} unit=" pts" now={t.recall} before={p.recall} />
        <Stat label="Active days" value={`${t.activeDays}/7`} now={t.activeDays} before={p.activeDays} />
      </div>

      {nothing ? (
        <section className="wr-card">
          <p className="np-small">No reading, reviews or questions recorded this week yet.</p>
        </section>
      ) : (
        <>
          <section className="wr-card">
            <h2>Day by day</h2>
            <div className="wr-bars">
              {report.days.map((d, i) => (
                <div key={d.day} className={d.day === today ? 'wr-bar today' : 'wr-bar'} title={`${toShamsi(d.day)}: ${d.reviews} reviews, ${d.pages} pages`}>
                  <span className="wr-bar-n">{d.reviews || ''}</span>
                  <span className="wr-bar-track">
                    <i style={{ height: `${(d.reviews / maxReviews) * 100}%` }} />
                  </span>
                  <span className="wr-bar-day">{DAY_LABEL[i]}</span>
                  <span className="wr-bar-pages">{d.pages ? `${d.pages}p` : '·'}</span>
                </div>
              ))}
            </div>
            <p className="wr-legend">Bars: card reviews · below: pages read</p>
            {t.reviews > 0 && (
              <>
                <div className="wr-dist" aria-label="Ratings">
                  {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                    <i key={r} style={{ width: `${(report.ratings[r] / ratingTotal) * 100}%`, background: RATING_COLOR[r] }} />
                  ))}
                </div>
                <div className="wr-dist-legend">
                  {(['again', 'hard', 'good', 'easy'] as const).map((r) => (
                    <span key={r}>
                      <i style={{ background: RATING_COLOR[r] }} />
                      {r[0].toUpperCase() + r.slice(1)} {report.ratings[r]}
                    </span>
                  ))}
                  <span>· New cards {t.newCards}</span>
                </div>
              </>
            )}
          </section>

          {(t.mistakes > 0 || t.questions > 0) && (
            <section className="wr-card">
              <h2>Where it went wrong</h2>
              {t.mistakes > 0 && (
                <>
                  <p className="wr-line">
                    <b>{t.mistakes}</b> missed cards{' '}
                    {report.mistakesByReason.map((m) => (
                      <span key={m.reason} className="wr-chip">
                        {REASON_LABEL[m.reason]} {m.count}
                      </span>
                    ))}
                  </p>
                  {report.weakChapters.map((c) => (
                    <Link key={c.chapterId} to={`/academy/reader/${c.chapterId}`} className="wr-row">
                      <span>{chapterLabel(c.chapterId)}</span>
                      <small>{c.count} missed · reread</small>
                    </Link>
                  ))}
                </>
              )}
              {t.questions > 0 && (
                <>
                  <p className="wr-line">
                    <b>{t.questions}</b> board questions · <b>{t.questionAccuracy}%</b> correct
                    {p.questionAccuracy != null && <Delta now={t.questionAccuracy} before={p.questionAccuracy} unit=" pts" />}
                  </p>
                  {report.weakTopics.map((w) => (
                    <div key={w.topic} className="wr-row static">
                      <span>{w.topic}</span>
                      <small>
                        {w.correct}/{w.total} correct
                      </small>
                    </div>
                  ))}
                </>
              )}
            </section>
          )}
        </>
      )}

      <section className="wr-card wr-next">
        <h2>Next week</h2>
        <ul>
          <li>
            <b>{report.dueNextWeek}</b> cards fall due in the 7 days after this week.
          </li>
          {report.weakChapters[0] && (
            <li>
              Reread <b>{chapterLabel(report.weakChapters[0].chapterId)}</b> — most misses this week.
            </li>
          )}
          {report.weakTopics[0] && (
            <li>
              Practice <b>{report.weakTopics[0].topic}</b> questions — lowest accuracy this week.
            </li>
          )}
          {t.activeDays < 5 && <li>Aim for a little on more days: {t.activeDays} of 7 days had any study this week.</li>}
        </ul>
        <div className="wr-actions">
          <Link className="np-btn sm" to="/academy/review">
            Review due cards
          </Link>
          <Link className="np-btn ghost sm" to="/academy/mistakes">
            My mistakes
          </Link>
        </div>
      </section>
    </div>
  )
}
