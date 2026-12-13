import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { listAllLibraryChapters, listLibraryBooks, listLibraryCardsByIds } from '../lib/api/library'
import { listLibraryCardMistakes } from '../lib/api/libraryMistakes'
import { listBoardMistakesSince, type WeekBoardMistake } from '../lib/api/boardQuestionAttempts'
import { isolateLatinRuns } from '../lib/bidiText'
import { toShamsi, toPersianDigits as toFaDigits } from '../lib/shamsi'
import { AcademyIcon } from '../components/icons'
import type { LibraryBook, LibraryCard, LibraryCardMistake, LibraryChapter, MistakeReason } from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'
import { setPlanCheck } from '../lib/api/studyPlan'
import { localIsoDate } from '../lib/dailyVerse'
import { isFriday } from '../lib/studyPlan'

const REASON_LABEL: Record<MistakeReason, string> = {
  knowledge_gap: "Didn't know it",
  misread: 'Misread the question',
  confused_similar: 'Confused with similar',
  guessed: 'Guessed',
}

export function MistakesPage() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [mistakes, setMistakes] = useState<LibraryCardMistake[]>([])
  const [cards, setCards] = useState<LibraryCard[]>([])
  const [chapters, setChapters] = useState<LibraryChapter[]>([])
  const [books, setBooks] = useState<LibraryBook[]>([])
  const [chapterFilter, setChapterFilter] = useState<string>('')
  const [reasonFilter, setReasonFilter] = useState<MistakeReason | null>(null)
  const [boardMistakes, setBoardMistakes] = useState<WeekBoardMistake[]>([])
  const [boardError, setBoardError] = useState<string | null>(null)

  useEffect(() => {
    // only the cards that have mistakes -- loading all ~15k cards was slow and failed on mobile
    const mistakesAndCards = listLibraryCardMistakes().then(
      async (rows) => [rows, await listLibraryCardsByIds(rows.map((m) => m.cardId))] as const
    )
    Promise.all([mistakesAndCards, listAllLibraryChapters(), listLibraryBooks()])
      .then(([[mistakeRows, cardRows], chapterRows, bookRows]) => {
        setMistakes(mistakeRows)
        setCards(cardRows)
        setChapters(chapterRows)
        setBooks(bookRows)
      })
      .catch((err) => setError(`Failed to load mistakes${err && typeof err === 'object' && 'message' in err ? ` — ${String(err.message)}` : ''}`))
      .finally(() => setLoading(false))
    // board questions answered wrong in the last 7 days -- what the Friday
    // «مرور هفتگی» step on the Today page means by «سؤال‌های غلط این هفته»
    const since = new Date()
    since.setDate(since.getDate() - 7)
    listBoardMistakesSince(since.toISOString())
      .then(setBoardMistakes)
      .catch((err) => setBoardError(`سؤال‌های غلط بارگذاری نشد${err && typeof err === 'object' && 'message' in err ? ` — ${String(err.message)}` : ''}`))
  }, [])

  const openBoardMistakes = boardMistakes.filter((m) => !m.fixedSince)

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards])
  const chapterById = useMemo(() => new Map(chapters.map((c) => [c.id, c])), [chapters])
  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books])

  const chaptersWithMistakes = useMemo(() => {
    const ids = new Set(mistakes.map((m) => m.chapterId))
    return chapters.filter((c) => ids.has(c.id)).sort((a, b) => a.chapterNumber - b.chapterNumber)
  }, [mistakes, chapters])

  const filtered = useMemo(
    () =>
      mistakes.filter(
        (m) => (!chapterFilter || m.chapterId === chapterFilter) && (!reasonFilter || m.reason === reasonFilter)
      ),
    [mistakes, chapterFilter, reasonFilter]
  )

  if (loading) return <NephronLoader />

  const today = localIsoDate(new Date())

  return (
    <div className="np-page">
      {isFriday(today) && <WeeklyDoneCard day={today} />}
      <section className="np-card np-fade" dir="rtl">
        <div className="np-head">
          <div className="np-head-l">
            <span className="np-ic">
              <AcademyIcon />
            </span>
            <h2 className="np-fa">سؤال‌های بورد غلط — ۷ روز اخیر</h2>
          </div>
          <span className="np-pill" style={{ color: '#9A3412', background: '#FDEBDD' }}>
            {toFaDigits(boardMistakes.length)}
          </span>
        </div>
        {boardError && <p className="form-error">{boardError}</p>}
        {boardMistakes.length === 0 ? (
          <p className="empty-state np-fa">این هفته سؤال بوردی را غلط نزده‌ای.</p>
        ) : (
          <>
            {openBoardMistakes.length > 0 && (
              <Link
                className="np-btn"
                style={{ alignSelf: 'flex-start', marginBottom: 10 }}
                to={`/study?tab=boardQuestions&questionIds=${openBoardMistakes.map((m) => m.questionId).join(',')}&scope=${encodeURIComponent('غلط‌های این هفته')}`}
              >
                تمرین دوبارهٔ {toFaDigits(openBoardMistakes.length)} سؤال ←
              </Link>
            )}
            <div className="td-cols" style={{ gap: 8 }}>
              {boardMistakes.map((m) => {
                const chapter = m.chapterId ? chapterById.get(m.chapterId) : undefined
                return (
                  <Link
                    key={m.questionId}
                    to={`/study?tab=boardQuestions&questionIds=${m.questionId}`}
                    className="td-row"
                  >
                    <span className="td-dot" style={{ background: m.fixedSince ? '#15803D' : '#C2410C' }} />
                    <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <b dir="auto">{isolateLatinRuns(m.question.slice(0, 90))}</b>
                      <span className="np-small">
                        {chapter ? `${chapter.title} · ` : ''}
                        {toShamsi(m.wrongAt)}
                        {m.fixedSince ? ' · ✓ بعداً درست زدی' : ''}
                      </span>
                    </span>
                  </Link>
                )
              })}
            </div>
          </>
        )}
      </section>

      <section className="np-card np-fade">
        <div className="np-head">
          <div className="np-head-l">
            <span className="np-ic">
              <AcademyIcon />
            </span>
            <h2>My mistakes — flashcards</h2>
          </div>
          <span className="np-pill" style={{ color: '#9A3412', background: '#FDEBDD' }}>
            {filtered.length}
          </span>
        </div>

        {error && <p className="form-error">{error}</p>}

        {chaptersWithMistakes.length > 0 && (
          <select
            value={chapterFilter}
            onChange={(e) => setChapterFilter(e.target.value)}
            aria-label="Filter by chapter"
          >
            <option value="">All chapters</option>
            {chaptersWithMistakes.map((c) => (
              <option key={c.id} value={c.id}>
                Ch {c.chapterNumber} · {c.title}
              </option>
            ))}
          </select>
        )}

        <div className="chapter-parts">
          <button type="button" className={reasonFilter === null ? 'on' : ''} onClick={() => setReasonFilter(null)}>
            All reasons
          </button>
          {(Object.keys(REASON_LABEL) as MistakeReason[]).map((r) => (
            <button key={r} type="button" className={reasonFilter === r ? 'on' : ''} onClick={() => setReasonFilter(r)}>
              {REASON_LABEL[r]}
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <p className="empty-state">
            {mistakes.length === 0 ? 'No mistakes logged yet — nice work.' : 'No mistakes match this filter.'}
          </p>
        ) : (
          <div className="td-cols" style={{ gap: 8 }}>
            {filtered.map((m) => {
              const card = cardById.get(m.cardId)
              const chapter = chapterById.get(m.chapterId)
              const book = chapter ? bookById.get(chapter.bookId) : undefined
              return (
                <Link
                  key={m.id}
                  to={`/academy/reader/${m.chapterId}${card?.sectionNumber ? `#s${card.sectionNumber}` : ''}`}
                  className="td-row"
                >
                  <span className="td-dot" style={{ background: '#C2410C' }} />
                  <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <b dir="rtl">{card ? isolateLatinRuns(card.front.slice(0, 70)) : '(card removed)'}</b>
                    <span className="np-small">
                      {chapter ? `Ch ${chapter.chapterNumber}` : ''} {book ? `· ${book.title}` : ''} · {toShamsi(m.createdAt)}
                    </span>
                  </span>
                  <span className="np-pill" style={{ color: '#9A3412', background: '#FDEBDD', flexShrink: 0 }}>
                    {REASON_LABEL[m.reason]}
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}

/** Fridays: one tap to tick «مرور هفتگی» on the Today plan after reviewing here. */
function WeeklyDoneCard({ day }: { day: string }) {
  const [state, setState] = useState<'idle' | 'saving' | 'done' | 'error'>('idle')
  async function markDone() {
    setState('saving')
    try {
      await setPlanCheck(day, 'weekly', true)
      setState('done')
    } catch {
      setState('error')
    }
  }
  return (
    <section className="np-card np-fade wk-done" dir="rtl">
      <div>
        <b className="np-fa">مرور هفتگی امروز (جمعه)</b>
        <span className="np-small np-fa">
          دوباره حل کردن سؤال‌های غلط این هفته خودکار تیک می‌خورد. اگر مرورت را این‌جا (کارت‌ها و شکاف‌ها) انجام دادی، خودت تمامش کن.
        </span>
      </div>
      {state === 'done' ? (
        <span className="wk-done-ok np-fa">✓ ثبت شد</span>
      ) : (
        <button type="button" className="np-btn" disabled={state === 'saving'} onClick={() => void markDone()}>
          {state === 'saving' ? '…' : state === 'error' ? 'دوباره امتحان کن' : 'مرور هفتگی انجام شد ✓'}
        </button>
      )}
    </section>
  )
}
