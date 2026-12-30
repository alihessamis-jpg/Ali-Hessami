import { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AnimatePresence, motion, type PanInfo } from 'framer-motion'
import { getLibraryChapter, listLibraryCardsForChapter, updateLibraryCardFsrs } from '../lib/api/library'
import { getUserSettings } from '../lib/api/settings'
import { getCachedChapterBundle } from '../lib/offlineCache'
import { describeError } from '../lib/describeError'
import { isolateLatinRuns } from '../lib/bidiText'
import { DEFAULT_REQUEST_RETENTION, scheduleFsrs } from '../lib/fsrs'
import { buildDecks, type DeckKind, type FlashItem } from '../lib/flashDeck'
import { shuffle } from '../lib/reviewQueue'
import { toPersianDigits } from '../lib/shamsi'
import { swipeDirection } from '../lib/swipe'
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion'
import { NephronLoader } from '../components/NephronLoader'
import type { LibraryCard, LibraryChapter } from '../types/domain'

type View = 'quiz' | 'cards'

const VIEWS: Array<{ view: View; label: string }> = [
  { view: 'quiz', label: 'آزمون' },
  { view: 'cards', label: 'فلش‌کارت' },
]
const DECK_LABEL: Record<DeckKind, string> = { exam: 'مرور امتحان', mcq: 'همهٔ تست‌ها', recall: 'جای خالی' }
const DECK_ORDER: DeckKind[] = ['exam', 'mcq', 'recall']

export function FlashcardsPage() {
  const { chapterId } = useParams<{ chapterId: string }>()
  const reduced = usePrefersReducedMotion()
  const [chapter, setChapter] = useState<LibraryChapter | null>(null)
  const [cards, setCards] = useState<LibraryCard[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [retention, setRetention] = useState(DEFAULT_REQUEST_RETENTION)

  const [view, setView] = useState<View>('cards')
  const [deckKind, setDeckKind] = useState<DeckKind | null>(null)
  /** Card ids in play order; null = the deck's own order. */
  const [order, setOrder] = useState<string[] | null>(null)
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState(1)
  const [flipped, setFlipped] = useState(false)
  /** Quiz picks: card id -> chosen option. */
  const [picks, setPicks] = useState<Record<string, number>>({})

  useEffect(() => {
    if (!chapterId) return
    let cancelled = false
    setLoading(true)
    Promise.all([getLibraryChapter(chapterId), listLibraryCardsForChapter(chapterId)])
      .catch(async (err) => {
        // Offline: use the copy saved when the chapter was last opened.
        const cached = await getCachedChapterBundle(chapterId)
        if (!cached) throw err
        return [cached.chapter, cached.cards] as const
      })
      .then(([chapterRow, cardRows]) => {
        if (cancelled) return
        setChapter(chapterRow)
        setCards(cardRows)
      })
      .catch((err) => {
        if (!cancelled) setError(describeError(err, 'فلش‌کارت‌ها باز نشد؛ دوباره امتحان کنید'))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    getUserSettings()
      .then((s) => {
        if (!cancelled) setRetention(s.targetRetention)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [chapterId])

  const decks = useMemo(() => buildDecks(cards), [cards])
  const available = DECK_ORDER.filter((k) => decks[k].length > 0 && (view === 'cards' || k !== 'recall'))
  const activeKind = deckKind && available.includes(deckKind) ? deckKind : available[0]

  const items = useMemo<FlashItem[]>(() => {
    const base = activeKind ? decks[activeKind] : []
    if (!order) return base
    const byId = new Map(base.map((i) => [i.id, i]))
    return order.map((id) => byId.get(id)).filter((i): i is FlashItem => !!i)
  }, [decks, activeKind, order])

  const total = items.length
  const current = items[index]
  const finished = total > 0 && index >= total
  const wrong = items.filter((i) => i.id in picks && !i.choices?.[picks[i.id]]?.correct)
  const answered = items.filter((i) => i.id in picks).length

  function restart(nextOrder: string[] | null) {
    setOrder(nextOrder)
    setIndex(0)
    setDirection(1)
    setFlipped(false)
    setPicks({})
  }

  function go(step: 1 | -1) {
    const next = index + step
    if (next < 0 || next > total) return
    setDirection(step)
    setFlipped(false)
    setIndex(next)
  }

  function pick(item: FlashItem, choiceIndex: number) {
    if (item.id in picks || !item.choices) return
    setPicks((prev) => ({ ...prev, [item.id]: choiceIndex }))
    const { next } = scheduleFsrs(item.card, item.choices[choiceIndex].correct ? 'good' : 'again', new Date(), retention)
    // Counts toward the spaced-review schedule; a failed save never blocks the quiz.
    updateLibraryCardFsrs(item.id, next).catch(() => {})
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    const dir = swipeDirection(info.offset.x, info.velocity.x)
    // Right-to-left reading: a swipe to the right brings the next card.
    if (dir !== 0) go(dir)
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.target as HTMLElement).closest?.('button, a, input')) return
      if (e.code === 'ArrowLeft') go(1)
      else if (e.code === 'ArrowRight') go(-1)
      else if (e.code === 'Space' && view === 'cards') {
        e.preventDefault()
        setFlipped((f) => !f)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  if (loading) return <NephronLoader />
  if (error) return <p className="form-error" dir="rtl">{error}</p>

  const slide = {
    enter: (d: number) => (reduced ? { opacity: 0 } : { opacity: 0, x: d * -56, scale: 0.97 }),
    center: { opacity: 1, x: 0, scale: 1 },
    exit: (d: number) => (reduced ? { opacity: 0 } : { opacity: 0, x: d * 56, scale: 0.97 }),
  }

  return (
    <div className="np-page np-fa" dir="rtl">
      <section className="fc-shell np-fade" aria-label="فلش‌کارت و آزمون فصل">
        <header className="fc-top">
          <Link className="fc-back" to={`/academy/reader/${chapterId}`}>
            → فصل {chapter ? toPersianDigits(chapter.chapterNumber) : ''}
          </Link>
          {total > 1 && (
            <button type="button" className="fc-link" onClick={() => restart(shuffle(items.map((i) => i.id)))}>
              🔀 ترتیب تصادفی
            </button>
          )}
        </header>

        <div className="fc-seg" role="tablist" aria-label="حالت مرور">
          {VIEWS.map((v) => (
            <button
              key={v.view}
              type="button"
              role="tab"
              aria-selected={view === v.view}
              onClick={() => {
                if (view === v.view) return
                setView(v.view)
                restart(null)
              }}
            >
              {view === v.view && (
                <motion.span layoutId="fc-seg-pill" className="fc-seg-pill" transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 480, damping: 38 }} />
              )}
              <span className="fc-seg-label">{v.label}</span>
            </button>
          ))}
        </div>

        {available.length > 1 && (
          <div className="fc-decks" role="group" aria-label="انتخاب دسته">
            {available.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={k === activeKind}
                onClick={() => {
                  setDeckKind(k)
                  restart(null)
                }}
              >
                {DECK_LABEL[k]} ({toPersianDigits(decks[k].length)})
              </button>
            ))}
          </div>
        )}

        {total === 0 && <p className="empty-state">این فصل هنوز کارتی ندارد.</p>}

        {total > 0 && (
          <>
            <div className="fc-count">
              {finished ? 'پایان' : `کارت ${toPersianDigits(index + 1)} از ${toPersianDigits(total)}`}
              {view === 'quiz' && answered > 0 && !finished && (
                <span>
                  {toPersianDigits(answered - wrong.length)} درست از {toPersianDigits(answered)}
                </span>
              )}
            </div>
            <div className="fc-bar" aria-hidden="true">
              <i style={{ transform: `scaleX(${Math.min(index / total, 1)})` }} />
            </div>

            <div className="fc-stage">
              <AnimatePresence mode="wait" initial={false} custom={direction}>
                <motion.div
                  key={finished ? 'end' : `${view}-${current.id}`}
                  custom={direction}
                  variants={slide}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ duration: reduced ? 0.01 : 0.2, ease: [0.16, 1, 0.3, 1] }}
                >
                  {finished ? (
                    <div className="fc-end" role="status">
                      <b>{view === 'quiz' ? `${toPersianDigits(answered - wrong.length)} از ${toPersianDigits(total)}` : 'همهٔ کارت‌ها را دیدید'}</b>
                      {view === 'quiz' && total - answered > 0 && <p>{toPersianDigits(total - answered)} سؤال بی‌پاسخ ماند.</p>}
                      {wrong.length > 0 && (
                        <button type="button" className="fc-btn solid" onClick={() => restart(wrong.map((i) => i.id))}>
                          مرور {toPersianDigits(wrong.length)} غلط
                        </button>
                      )}
                      <button type="button" className="fc-btn" onClick={() => restart(null)}>
                        از اول
                      </button>
                    </div>
                  ) : view === 'cards' ? (
                    <FlipCard item={current} flipped={flipped} reduced={reduced} onFlip={() => setFlipped((f) => !f)} onDragEnd={onDragEnd} />
                  ) : (
                    <QuizCard item={current} picked={picks[current.id]} onPick={(i) => pick(current, i)} />
                  )}
                </motion.div>
              </AnimatePresence>
            </div>

            {!finished && (
              <div className="fc-nav">
                <button type="button" className="fc-btn" disabled={index === 0} onClick={() => go(-1)}>
                  قبلی
                </button>
                <button type="button" className="fc-btn solid" onClick={() => go(1)}>
                  {index === total - 1 ? 'پایان' : 'بعدی'}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}

function FlipCard({
  item,
  flipped,
  reduced,
  onFlip,
  onDragEnd,
}: {
  item: FlashItem
  flipped: boolean
  reduced: boolean
  onFlip: () => void
  onDragEnd: (e: unknown, info: PanInfo) => void
}) {
  return (
    <motion.div className="fc-drag" drag="x" dragDirectionLock dragSnapToOrigin dragElastic={0.5} dragConstraints={{ left: 0, right: 0 }} onDragEnd={onDragEnd}>
      <motion.button
        type="button"
        className="fc-flip"
        aria-label={flipped ? 'نمایش سؤال' : 'نمایش جواب'}
        animate={{ rotateY: flipped ? 180 : 0 }}
        transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 28 }}
        onTap={onFlip}
        onKeyDown={(e) => {
          // onTap covers pointer and Enter; keep Space working too.
          if (e.code === 'Space') {
            e.preventDefault()
            onFlip()
          }
        }}
      >
        <span className="fc-face" aria-hidden={flipped}>
          {item.card.highYield && <span className="fc-star">⭐ پرنکته</span>}
          <span className="fc-main">{isolateLatinRuns(item.question)}</span>
          <span className="fc-hint">نمایش جواب</span>
        </span>
        <span className="fc-face back" aria-hidden={!flipped}>
          <span className="fc-main">{isolateLatinRuns(item.answer)}</span>
          {item.explanation && <span className="fc-sub">{isolateLatinRuns(item.explanation)}</span>}
          <span className="fc-hint">نمایش سؤال</span>
        </span>
      </motion.button>
    </motion.div>
  )
}

function QuizCard({ item, picked, onPick }: { item: FlashItem; picked: number | undefined; onPick: (index: number) => void }) {
  const done = picked !== undefined
  const right = done && !!item.choices?.[picked]?.correct
  return (
    <div className="fc-quiz">
      <p className="fc-main">{isolateLatinRuns(item.question)}</p>
      <div className="fc-opts">
        {item.choices?.map((choice, i) => (
          <button
            key={i}
            type="button"
            className={!done ? '' : choice.correct ? 'is-right' : i === picked ? 'is-wrong' : 'is-dim'}
            disabled={done}
            onClick={() => onPick(i)}
          >
            <span>{isolateLatinRuns(choice.text.replace(/\*\*?/g, ''))}</span>
            {done && (choice.correct ? <i aria-label="درست">✓</i> : i === picked && <i aria-label="غلط">✕</i>)}
          </button>
        ))}
      </div>
      {done && (
        <motion.div className={right ? 'fc-verdict is-right' : 'fc-verdict is-wrong'} role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.2 }}>
          <b>{right ? 'درست است.' : 'این بار نه.'}</b> {isolateLatinRuns(item.explanation ?? `جواب درست: ${item.answer}`)}
        </motion.div>
      )}
    </div>
  )
}
