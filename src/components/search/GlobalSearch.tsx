import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion, type Variants } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import { BookIcon, FlashcardsIcon, MedicationsIcon, PatientsIcon, QuizIcon, SearchIcon } from '../icons'
import {
  pageLabel,
  passageHref,
  searchCards,
  searchLibrary,
  searchPatients,
  snippetToSafeHtml,
  type CardHit,
  type LibraryHit,
  type PatientHit,
} from '../../lib/api/search'
import {
  listBoardSources,
  QUESTION_TYPE_LABEL,
  randomBoardQuestion,
  searchBoardQuestions,
  shortSource,
  type BoardHit,
  type BoardSource,
} from '../../lib/api/boardSearch'
import { addBoardQuestionAttempt } from '../../lib/api/boardQuestionAttempts'
import { searchDrugsInQuestion, type DrugHit } from '../../lib/api/sourceSearch'
import { QUICK_TOPICS, translateQuery } from '../../lib/searchSynonyms'
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion'
import { useAssistant } from '../assistant/AssistantProvider'

// Global search («جستجو»): books & guidelines, board questions (every exam
// year, StatPearls, in-ward exams — answerable right here), drugs, cards and
// patients, all from Nephron's own data; the AI only on «پرسیدن از AI».

// ---------------------------------------------------------------- context
interface GlobalSearchApi {
  open: (initial?: string) => void
}

const GlobalSearchContext = createContext<GlobalSearchApi>({ open: () => {} })

export function useGlobalSearch() {
  return useContext(GlobalSearchContext)
}

export function GlobalSearchProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; initial: string }>({ open: false, initial: '' })
  const open = useCallback((initial = '') => setState({ open: true, initial }), [])
  const close = useCallback(() => setState((s) => ({ ...s, open: false })), [])

  // ⌘K / Ctrl+K anywhere, or "/" when not typing in a field.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        open()
      } else if (e.key === '/' && !typing) {
        e.preventDefault()
        open()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const api = useMemo(() => ({ open }), [open])
  return (
    <GlobalSearchContext.Provider value={api}>
      {children}
      <AnimatePresence>{state.open && <SearchOverlay key="gs" initial={state.initial} onClose={close} />}</AnimatePresence>
    </GlobalSearchContext.Provider>
  )
}

/** The magnifier button placed in the mobile header and the sidebar. */
export function GlobalSearchButton({ className, label = 'جستجو' }: { className?: string; label?: string }) {
  const { open } = useGlobalSearch()
  return (
    <button type="button" className={className ?? 'gs-trigger'} onClick={() => open()} aria-label="جستجوی سراسری" title="جستجو (⌘K)">
      <SearchIcon />
      <span>{label}</span>
    </button>
  )
}

// ---------------------------------------------------------------- data
type Tab = 'all' | 'board' | 'library' | 'drugs' | 'cards' | 'patients'

interface Results {
  library: LibraryHit[]
  board: BoardHit[]
  drugs: DrugHit[]
  cards: CardHit[]
  patients: PatientHit[]
  /** the query actually used, when the Persian/English translation found more */
  translated: string | null
}
const EMPTY: Results = { library: [], board: [], drugs: [], cards: [], patients: [], translated: null }

const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: 'همه' },
  { id: 'board', label: 'سؤالات بورد' },
  { id: 'library', label: 'کتاب و گایدلاین' },
  { id: 'drugs', label: 'داروها' },
  { id: 'cards', label: 'کارت‌ها' },
  { id: 'patients', label: 'بیماران' },
]

const RECENT_KEY = 'nephron.recentSearches'
function loadRecent(): string[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}
function saveRecent(list: string[]) {
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8)))
  } catch {
    // storage off: recent searches last for this visit only
  }
}

const settle = <T,>(p: Promise<T[]>) =>
  p.catch((e) => {
    console.warn('search group failed', e)
    return [] as T[]
  })

async function runSearch(q: string, sources: string[]): Promise<Results> {
  const once = async (term: string) => {
    const [library, board, drugs, cards, patients] = await Promise.all([
      settle(searchLibrary(term, { k: 12 })),
      settle(searchBoardQuestions(term, 24, sources)),
      settle(searchDrugsInQuestion(term, 5)),
      settle(searchCards(term, 8)),
      settle(searchPatients(term, 6)),
    ])
    return { library, board, drugs, cards, patients }
  }
  const first = await once(q)
  // Persian query and English text (or the reverse): try the other language when little was found
  const alt = translateQuery(q)
  if (alt && first.library.length + first.board.length < 4) {
    const second = await once(alt)
    const merge = <T,>(a: T[], b: T[], key: (x: T) => string) => {
      const seen = new Set(a.map(key))
      return [...a, ...b.filter((x) => !seen.has(key(x)))]
    }
    return {
      library: merge(first.library, second.library, (h) => h.chunkId),
      board: merge(first.board, second.board, (h) => h.id),
      drugs: merge(first.drugs, second.drugs, (h) => h.id),
      cards: merge(first.cards, second.cards, (h) => h.cardId),
      patients: first.patients,
      translated: second.library.length + second.board.length ? alt : null,
    }
  }
  return { ...first, translated: null }
}

const fa = (n: number) => n.toLocaleString('fa-IR')

function Snip({ html }: { html: string }) {
  return <span className="gs-snip" dir="auto" dangerouslySetInnerHTML={{ __html: snippetToSafeHtml(html) }} />
}

// ---------------------------------------------------------------- overlay
function SearchOverlay({ initial, onClose }: { initial: string; onClose: () => void }) {
  const navigate = useNavigate()
  const reduced = usePrefersReducedMotion()
  const { open: openAssistant } = useAssistant()
  const inputRef = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState(initial)
  const [results, setResults] = useState<Results>(EMPTY)
  const [loading, setLoading] = useState(false)
  const [searched, setSearched] = useState('')
  const [tab, setTab] = useState<Tab>('all')
  const [recent, setRecent] = useState<string[]>(loadRecent)
  const [boardSources, setBoardSources] = useState<BoardSource[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [random, setRandom] = useState<BoardHit | null>(null)
  const [randomBusy, setRandomBusy] = useState(false)
  const reqId = useRef(0)

  useEffect(() => {
    inputRef.current?.focus()
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = prev
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  useEffect(() => {
    listBoardSources()
      .then(setBoardSources)
      .catch(() => setBoardSources([]))
  }, [])

  // Debounced search; stale responses are dropped.
  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) {
      setResults(EMPTY)
      setSearched('')
      setLoading(false)
      return
    }
    setLoading(true)
    const id = ++reqId.current
    const t = window.setTimeout(async () => {
      const r = await runSearch(term, picked)
      if (id !== reqId.current) return
      setResults(r)
      setSearched(term)
      setLoading(false)
    }, 300)
    return () => window.clearTimeout(t)
  }, [q, picked])

  const remember = useCallback(
    (term: string) => {
      const t = term.trim()
      if (t.length < 2) return
      const next = [t, ...recent.filter((x) => x !== t)].slice(0, 8)
      setRecent(next)
      saveRecent(next)
    },
    [recent],
  )

  function go(path: string) {
    remember(q)
    onClose()
    navigate(path)
  }

  function askAi() {
    const prompt = q.trim()
    remember(prompt)
    onClose()
    openAssistant({ mode: 'general', prompt, autoSend: true })
  }

  async function rollRandom() {
    setRandomBusy(true)
    try {
      setRandom(await randomBoardQuestion(picked.length ? picked : boardSources.filter((s) => s.source.startsWith('بورد')).map((s) => s.source)))
    } finally {
      setRandomBusy(false)
    }
  }

  const counts: Record<Tab, number> = {
    all: results.library.length + results.board.length + results.drugs.length + results.cards.length + results.patients.length,
    board: results.board.length,
    library: results.library.length,
    drugs: results.drugs.length,
    cards: results.cards.length,
    patients: results.patients.length,
  }
  const typing = q.trim().length >= 2
  const show = (t: Tab) => tab === 'all' || tab === t
  const limit = (t: Tab) => (tab === 'all' ? (t === 'board' ? 4 : 3) : 99)

  const panelMotion = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : { initial: { opacity: 0, y: 16, scale: 0.98 }, animate: { opacity: 1, y: 0, scale: 1 }, exit: { opacity: 0, y: 10, scale: 0.99 } }
  const listV: Variants = { hidden: {}, show: { transition: { staggerChildren: reduced ? 0 : 0.035 } } }
  const itemV: Variants = reduced
    ? { hidden: { opacity: 0 }, show: { opacity: 1 } }
    : { hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 420, damping: 32 } } }

  function More({ t }: { t: Tab }) {
    if (tab !== 'all' || counts[t] <= limit(t)) return null
    return (
      <button type="button" className="gs-more" onClick={() => setTab(t)}>
        نمایش همه ({fa(counts[t])}) ‹
      </button>
    )
  }

  return (
    <>
      <motion.div className="gs-backdrop" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.div
        className="gs-panel gs2"
        role="dialog"
        aria-modal="true"
        aria-label="جستجوی سراسری"
        dir="rtl"
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        {...panelMotion}
      >
        <div className={loading ? 'gs-bar gs2-bar busy' : 'gs-bar gs2-bar'}>
          <SearchIcon className="gs-bar-icon" />
          <input
            ref={inputRef}
            type="search"
            enterKeyHint="search"
            dir="auto"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && remember(q)}
            placeholder="هر سؤالی داری بپرس یا یک کلمه بنویس…"
            aria-label="عبارت جستجو"
          />
          {q && (
            <button type="button" className="gs-clear" onClick={() => (setQ(''), inputRef.current?.focus())} aria-label="پاک کردن">
              ✕
            </button>
          )}
          <button type="button" className="gs-close" onClick={onClose}>
            بستن
          </button>
        </div>

        {typing && (
          <div className="gs-tabs" role="tablist" aria-label="نوع نتیجه">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? 'gs-tab on' : 'gs-tab'}
                onClick={() => setTab(t.id)}
              >
                {tab === t.id && <motion.span layoutId="gs-tab-pill" className="gs-tab-pill" transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
                <span className="gs-tab-label">{t.label}</span>
                {searched && counts[t.id] > 0 && <span className="gs-tab-n">{fa(counts[t.id])}</span>}
              </button>
            ))}
          </div>
        )}

        {typing && (tab === 'board' || tab === 'all') && boardSources.length > 0 && (
          <div className="gs-sources" aria-label="منبع سؤال">
            <button type="button" className={picked.length === 0 ? 'gs-src-chip on' : 'gs-src-chip'} onClick={() => setPicked([])}>
              همهٔ منابع
            </button>
            {boardSources.map((s) => {
              const on = picked.includes(s.source)
              return (
                <button
                  key={s.source}
                  type="button"
                  className={on ? 'gs-src-chip on' : 'gs-src-chip'}
                  aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== s.source) : [...p, s.source]))}
                  title={s.source}
                >
                  {shortSource(s.source)} <span>{fa(s.n)}</span>
                </button>
              )
            })}
          </div>
        )}

        <div className="gs-body">
          {!typing && (
            <motion.div className="gs-home" variants={listV} initial="hidden" animate="show">
              {recent.length > 0 && (
                <motion.section variants={itemV} className="gs-home-sec">
                  <h3>
                    جستجوهای اخیر
                    <button type="button" className="gs-link" onClick={() => (setRecent([]), saveRecent([]))}>
                      پاک کردن
                    </button>
                  </h3>
                  <div className="gs-chips">
                    {recent.map((r) => (
                      <button key={r} type="button" className="gs-chip" dir="auto" onClick={() => setQ(r)}>
                        🕘 {r}
                      </button>
                    ))}
                  </div>
                </motion.section>
              )}
              <motion.section variants={itemV} className="gs-home-sec">
                <h3>مباحث پرتکرار بورد</h3>
                <div className="gs-chips">
                  {QUICK_TOPICS.map((t) => (
                    <button key={t} type="button" className="gs-chip" dir="auto" onClick={() => setQ(t)}>
                      {t}
                    </button>
                  ))}
                </div>
              </motion.section>
              <motion.section variants={itemV} className="gs-home-sec">
                <h3>یک سؤال بورد برای همین حالا</h3>
                <button type="button" className="gs-dice" onClick={() => void rollRandom()} disabled={randomBusy}>
                  <motion.span
                    aria-hidden="true"
                    animate={randomBusy && !reduced ? { rotate: 360 } : { rotate: 0 }}
                    transition={randomBusy ? { repeat: Infinity, duration: 0.6, ease: 'linear' } : { duration: 0.2 }}
                  >
                    🎲
                  </motion.span>
                  {random ? 'یک سؤال دیگر' : 'سؤال تصادفی از بوردهای گذشته'}
                </button>
                <AnimatePresence mode="wait">
                  {random && (
                    <motion.div key={random.id} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
                      <BoardCard hit={random} defaultOpen onOpenChapter={(id) => go(passageHref(id, null))} />
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.section>
              <p className="gs-hint small">
                فارسی یا انگلیسی بنویس؛ سؤال کامل هم می‌شود — مثلاً «درمان سندرم نفروتیک مقاوم به استروئید» یا <bdi>C3NeF</bdi>. میان‌بر: <bdi>⌘K</bdi>
              </p>
            </motion.div>
          )}

          {typing && loading && !searched && <Skeleton />}

          {typing && searched && (
            <>
              <button type="button" className="gs-ask-ai" onClick={askAi}>
                <span className="gs-ask-ai-glow" aria-hidden="true" />✨ پرسیدن همین سؤال از AI
              </button>
              {results.translated && (
                <p className="gs-trans">
                  نتایج «<bdi>{results.translated}</bdi>» هم اضافه شد.
                </p>
              )}
              {!loading && counts.all === 0 && (
                <div className="gs-empty">
                  <span aria-hidden="true">🔍</span>
                  <b>چیزی برای «{searched}» پیدا نشد</b>
                  <span>کلمهٔ کوتاه‌تر، نام انگلیسی بیماری یا دارو را امتحان کن، یا از AI بپرس.</span>
                </div>
              )}
              {!loading && counts.all > 0 && counts[tab] === 0 && <p className="gs-hint">در این دسته نتیجه‌ای نیست؛ «همه» را ببین.</p>}

              <motion.div key={`${searched}|${tab}|${picked.join(',')}`} variants={listV} initial="hidden" animate="show" className={loading ? 'gs-results stale' : 'gs-results'}>
                {show('board') && results.board.length > 0 && (
                  <motion.section variants={itemV} className="gs-group">
                    <h3>
                      <QuizIcon /> سؤالات بورد و بانک سؤال <span className="gs-count">{fa(results.board.length)}</span>
                    </h3>
                    {results.board.slice(0, limit('board')).map((h) => (
                      <motion.div key={h.id} variants={itemV}>
                        <BoardCard hit={h} onOpenChapter={(id) => go(passageHref(id, null))} />
                      </motion.div>
                    ))}
                    <More t="board" />
                  </motion.section>
                )}

                {show('library') && results.library.length > 0 && (
                  <motion.section variants={itemV} className="gs-group">
                    <h3>
                      <BookIcon /> کتاب‌ها و گایدلاین‌ها <span className="gs-count">{fa(results.library.length)}</span>
                    </h3>
                    {results.library.slice(0, limit('library')).map((h) => (
                      <motion.button variants={itemV} key={h.chunkId} type="button" className="gs-item" onClick={() => go(passageHref(h.chapterId, h.anchor))}>
                        <span className="gs-src" dir="ltr">
                          {h.bookTitle ? `${h.bookTitle} · ` : ''}Ch {h.chapterNumber}
                          {h.partNumber != null ? ` · Part ${h.partNumber}` : ''}
                          {pageLabel(h.pageFrom, h.pageTo) ? ` · ${pageLabel(h.pageFrom, h.pageTo)}` : ''}
                        </span>
                        <span className="gs-title" dir="auto">
                          {h.heading || h.chapterTitle}
                        </span>
                        <Snip html={h.snippet} />
                      </motion.button>
                    ))}
                    <More t="library" />
                  </motion.section>
                )}

                {show('drugs') && results.drugs.length > 0 && (
                  <motion.section variants={itemV} className="gs-group">
                    <h3>
                      <MedicationsIcon /> داروها <span className="gs-count">{fa(results.drugs.length)}</span>
                    </h3>
                    {results.drugs.slice(0, limit('drugs')).map((d) => (
                      <motion.button variants={itemV} key={d.id} type="button" className="gs-item" onClick={() => go(`/peds-kb?tab=ref&drug=${d.id}`)}>
                        <span className="gs-src" dir="ltr">
                          {d.sourceKey?.startsWith('hl23:') ? 'Harriet Lane 23e' : d.sourceKey?.startsWith('utd:') ? 'UpToDate' : d.source ?? 'Nephron'}
                        </span>
                        <span className="gs-title" dir="ltr">
                          {d.medication}
                        </span>
                        {d.indication && (
                          <span className="gs-snip" dir="auto">
                            {d.indication.slice(0, 160)}
                          </span>
                        )}
                      </motion.button>
                    ))}
                    <More t="drugs" />
                  </motion.section>
                )}

                {show('cards') && results.cards.length > 0 && (
                  <motion.section variants={itemV} className="gs-group">
                    <h3>
                      <FlashcardsIcon /> کارت‌ها <span className="gs-count">{fa(results.cards.length)}</span>
                    </h3>
                    {results.cards.slice(0, limit('cards')).map((c) => (
                      <motion.div variants={itemV} key={c.cardId}>
                        <FlipCard card={c} onOpen={c.chapterId ? () => go(passageHref(c.chapterId!, c.sectionNumber ? `s${c.sectionNumber}` : null)) : undefined} />
                      </motion.div>
                    ))}
                    <More t="cards" />
                  </motion.section>
                )}

                {show('patients') && results.patients.length > 0 && (
                  <motion.section variants={itemV} className="gs-group">
                    <h3>
                      <PatientsIcon /> بیماران <span className="gs-count">{fa(results.patients.length)}</span>
                    </h3>
                    {results.patients.slice(0, limit('patients')).map((p) => (
                      <motion.button variants={itemV} key={p.id} type="button" className="gs-item gs-patient" onClick={() => go(`/patients/${p.id}`)}>
                        <span className="gs-title" dir="auto">
                          {p.name}
                        </span>
                        {(p.code || p.bed || p.diagnosis) && (
                          <span className="gs-snip">
                            {[
                              p.code && (
                                <span key="c">
                                  کد <bdi>{p.code}</bdi>
                                </span>
                              ),
                              p.bed && (
                                <span key="b">
                                  تخت <bdi>{p.bed}</bdi>
                                </span>
                              ),
                              p.diagnosis && <bdi key="d">{p.diagnosis}</bdi>,
                            ]
                              .filter(Boolean)
                              .flatMap((el, i) => (i ? [<span key={`s${i}`}> · </span>, el] : [el]))}
                          </span>
                        )}
                      </motion.button>
                    ))}
                    <More t="patients" />
                  </motion.section>
                )}
              </motion.div>
            </>
          )}
        </div>
      </motion.div>
    </>
  )
}

function Skeleton() {
  return (
    <div className="gs-skel" aria-label="در حال جستجو">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="gs-skel-row" style={{ animationDelay: `${i * 90}ms` }}>
          <i style={{ width: '38%' }} />
          <i style={{ width: '86%' }} />
          <i style={{ width: '64%' }} />
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- a flashcard: tap to flip
function FlipCard({ card, onOpen }: { card: CardHit; onOpen?: () => void }) {
  const [flipped, setFlipped] = useState(false)
  return (
    <div className="gs-item gs-card">
      {card.chapterTitle && (
        <span className="gs-src" dir="ltr">
          {card.chapterTitle}
        </span>
      )}
      <button type="button" className="gs-card-face" onClick={() => setFlipped((f) => !f)} aria-expanded={flipped}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={flipped ? 'b' : 'f'}
            initial={{ rotateX: -80, opacity: 0 }}
            animate={{ rotateX: 0, opacity: 1 }}
            exit={{ rotateX: 80, opacity: 0 }}
            transition={{ duration: 0.22 }}
            className={flipped ? 'gs-card-back' : 'gs-card-front'}
            dir="auto"
          >
            {flipped ? card.back || '—' : card.front}
          </motion.span>
        </AnimatePresence>
        <span className="gs-card-hint">{flipped ? 'برگشت' : 'برای دیدن جواب بزن'}</span>
      </button>
      {onOpen && (
        <button type="button" className="gs-link" onClick={onOpen}>
          باز کردن در فصل ←
        </button>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- a board question: answer it right here
export function BoardCard({ hit, defaultOpen = false, onOpenChapter }: { hit: BoardHit; defaultOpen?: boolean; onOpenChapter: (chapterId: string) => void }) {
  const [open, setOpen] = useState(defaultOpen)
  const [picked, setPicked] = useState<number | null>(null)
  const [revealed, setRevealed] = useState(false)
  const [saved, setSaved] = useState<'idle' | 'ok' | 'fail'>('idle')
  const isMcq = hit.type === 'mcq' && !!hit.options?.length && hit.correctIndex != null
  const answered = picked != null
  const correct = answered && picked === hit.correctIndex

  async function choose(i: number) {
    if (answered || !isMcq) return
    setPicked(i)
    setRevealed(true)
    try {
      await addBoardQuestionAttempt({ questionId: hit.id, selectedIndex: i, isCorrect: i === hit.correctIndex })
      setSaved('ok')
    } catch {
      setSaved('fail')
    }
  }

  const prev =
    hit.attempts > 0 ? (
      <span className={hit.lastCorrect ? 'gs-badge ok' : 'gs-badge bad'}>
        {hit.lastCorrect ? '✓' : '✗'} قبلاً {fa(hit.attempts)} بار
      </span>
    ) : (
      <span className="gs-badge new">جدید</span>
    )

  return (
    <div className={open ? 'gs-item gs-bq open' : 'gs-item gs-bq'}>
      <button type="button" className="gs-bq-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className="gs-bq-badges">
          <span className={hit.source?.startsWith('بورد') ? 'gs-badge board' : 'gs-badge'}>{shortSource(hit.source)}</span>
          <span className="gs-badge type">{QUESTION_TYPE_LABEL[hit.type] ?? hit.type}</span>
          {prev}
        </span>
        {open ? (
          <span className="gs-bq-q" dir="auto">
            {hit.question}
          </span>
        ) : (
          <Snip html={hit.snippet || hit.question} />
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="gs-bq-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          >
            {isMcq && (
              <ol className="gs-opts">
                {hit.options!.map((o, i) => {
                  const state = !answered ? '' : i === hit.correctIndex ? 'right' : i === picked ? 'wrong' : 'dim'
                  return (
                    <motion.li
                      key={i}
                      className={`gs-opt ${state}`}
                      animate={state === 'wrong' ? { x: [0, -6, 6, -4, 4, 0] } : state === 'right' ? { scale: [1, 1.03, 1] } : {}}
                      transition={{ duration: 0.4 }}
                    >
                      <button type="button" onClick={() => void choose(i)} disabled={answered} dir="auto">
                        <span className="gs-opt-n">{fa(i + 1)}</span>
                        <bdi>{o}</bdi>
                        {state === 'right' && <span className="gs-opt-mark">✓</span>}
                        {state === 'wrong' && <span className="gs-opt-mark">✗</span>}
                      </button>
                    </motion.li>
                  )
                })}
              </ol>
            )}

            {!isMcq && !revealed && (
              <button type="button" className="gs-reveal" onClick={() => setRevealed(true)}>
                نمایش پاسخ
              </button>
            )}

            <AnimatePresence>
              {revealed && (
                <motion.div className="gs-answer" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                  {isMcq && answered && (
                    <p className={correct ? 'gs-verdict ok' : 'gs-verdict bad'}>
                      {correct ? '🎉 درست جواب دادی' : `پاسخ درست: گزینهٔ ${fa((hit.correctIndex ?? 0) + 1)}`}
                      {saved === 'ok' && <span className="gs-saved"> · در کارنامهٔ بورد ثبت شد</span>}
                    </p>
                  )}
                  {!isMcq && hit.type === 'true_false' && hit.correctBool != null && <p className="gs-verdict ok">پاسخ: {hit.correctBool ? 'صحیح' : 'غلط'}</p>}
                  {!isMcq && hit.fillAnswers && hit.fillAnswers.length > 0 && (
                    <p className="gs-verdict ok">
                      پاسخ: <bdi>{hit.fillAnswers.join(' · ')}</bdi>
                    </p>
                  )}
                  {!isMcq && hit.type === 'mcq' && hit.options && hit.correctIndex != null && (
                    <p className="gs-verdict ok">
                      پاسخ: <bdi>{hit.options[hit.correctIndex]}</bdi>
                    </p>
                  )}
                  {hit.modelAnswer && (
                    <p className="gs-expl" dir="auto">
                      {hit.modelAnswer}
                    </p>
                  )}
                  {hit.explanation && (
                    <p className="gs-expl" dir="auto">
                      {hit.explanation}
                    </p>
                  )}
                </motion.div>
              )}
            </AnimatePresence>

            {hit.chapterId && (
              <button type="button" className="gs-link" onClick={() => onOpenChapter(hit.chapterId!)}>
                خواندن فصل مربوط{hit.chapterTitle ? `: ${hit.chapterTitle}` : ''} ←
              </button>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
