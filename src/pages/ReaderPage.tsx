import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import JSZip from 'jszip'
import {
  addLibraryCard,
  addLibraryCards,
  addLibraryChapterFigure,
  addLibraryHighlight,
  approveLibraryCard,
  approveLibraryCards,
  deleteLibraryChapterFigure,
  ensureLibraryBookSeeded,
  getLibraryBook,
  getLibraryChapter,
  importChapterNote,
  listLibraryCardsForChapter,
  listLibraryChapterFigures,
  listLibraryChapterParts,
  listLibraryHighlights,
  listTopicIdsForChapter,
  logPagesRead,
  listReadingLog,
  updateLibraryCardFsrs,
  updateLibraryChapter,
  updateLibraryChapterPart,
  type ChapterNoteImageInput,
} from '../lib/api/library'
import { deleteChapterFigureFile } from '../lib/storage'
import { ChapterSlidesPanel } from '../components/library/ChapterSlidesPanel'
import { collectFigureFiles, matchFigureFiles } from '../lib/figureBatch'
import { cacheChapterBundle, evictCachedFigure, getCachedChapterBundle, resolveFigureUrl } from '../lib/offlineCache'
import { listAcademyTopics } from '../lib/api/academy'
import { listPatientIdsForTopic } from '../lib/api/academyTopicPatients'
import { listPatients } from '../lib/api/patients'
import { ChapterProse, type MakeCardPayload, type MakeCardsFromTablePayload } from '../components/library/ChapterProse'
import { ClinicalSummaryBox } from '../components/library/ClinicalSummaryBox'
import { PatientCaseCardForm } from '../components/library/PatientCaseCardForm'
import { splitNoteBlocks, type NoteBlock } from '../lib/chapterNoteBlocks'
import { describeError } from '../lib/describeError'
import { parseSections, estimateMinutesLeft } from '../lib/libraryNote'
import { DEFAULT_REQUEST_RETENTION, scheduleFsrs, isCardMastered } from '../lib/fsrs'
import { getUserSettings } from '../lib/api/settings'
import { AcademyIcon, CalendarIcon, PatientsIcon, QuizIcon } from '../components/icons'
import { requestChapterSuggestions } from '../lib/api/aiSuggestions'
import {
  approveBoardQuestionSuggestion,
  listBoardQuestionsForChapter,
  listPendingBoardQuestions,
  rejectBoardQuestionSuggestion,
} from '../lib/api/boardQuestions'
import { addBoardQuestionAttempt } from '../lib/api/boardQuestionAttempts'
import { SelectionAsk } from '../components/assistant/SelectionAsk'
import { useAssistant } from '../components/assistant/AssistantProvider'
import { STUDY_CHIPS } from '../components/assistant/AssistantChat'
import { TranslatedChapter } from '../components/library/TranslatedChapter'
import { ReadingGoalBar } from '../components/library/ReadingGoalBar'
import { FocusBar } from '../components/library/FocusBar'
import { getBookCover } from '../lib/bookCovers'
import { localIsoDate } from '../lib/dailyVerse'
import { targetsForWeek, weekIndexFor } from '../lib/studyPlan'
import { buildChapterExport, chapterExportFileName, shareOrDownloadText } from '../lib/chapterExport'

const TEXT_SCALE_KEY = 'np-reader-text-scale'
const TEXT_SCALE_MIN = 0.9
const TEXT_SCALE_MAX = 1.6
const TRANSLATE_CHAPTER_PROMPT =
  'این فصل را بخش‌به‌بخش به فارسی روان ترجمه کن. اصطلاحات پزشکی، نام داروها، اعداد، واحدها و شمارهٔ توصیه‌ها را به انگلیسی نگه دار. از بخش اول شروع کن (chapter_outline و read_section)، متن هر بخش را کامل ترجمه کن و بعد از هر بخش بپرس بخش بعدی را ترجمه کنم یا نه.'
import type {
  AcademyTopic,
  BoardQuestion,
  FsrsRating,
  LibraryCard,
  LibraryChapter,
  LibraryChapterFigure,
  LibraryChapterPart,
  LibraryHighlight,
  McqOptions,
  Patient,
} from '../types/domain'
import { NephronLoader } from '../components/NephronLoader'
import { useBreadcrumbTitle } from '../components/Breadcrumbs'

const IMAGE_EXT_RE = /\.(jpe?g|png|gif|webp)$/i

const QUICK_CHECK_SIZE = 4

interface QuickCheckQuestion {
  card: LibraryCard
  options: string[]
  correctIndex: number
}

function shuffle<T>(items: T[]): T[] {
  const copy = [...items]
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[copy[i], copy[j]] = [copy[j], copy[i]]
  }
  return copy
}

function isMcqOptions(o: LibraryCard['options']): o is McqOptions {
  return !!o && 'choices' in o
}

// v1.2: the chapter's own board-style MCQs make a better quick check than a
// generated one (real distractors, a real explanation) -- use them first and
// only fall back to picking-and-faking-options-from-other-cards if the
// chapter has none.
function buildQuickCheck(cards: LibraryCard[]): QuickCheckQuestion[] {
  const mcqPool = cards.filter((c) => c.kind === 'mcq' && isMcqOptions(c.options) && c.options.choices.length > 0)
  if (mcqPool.length > 0) {
    const picked = shuffle(mcqPool).slice(0, QUICK_CHECK_SIZE)
    return picked.map((card) => {
      const choices = (card.options as McqOptions).choices
      const options = choices.map((c) => c.text)
      const correctIndex = Math.max(0, choices.findIndex((c) => c.correct))
      return { card, options, correctIndex }
    })
  }
  const pool = cards.filter(
    (c) => c.kind !== 'patient_case' && c.kind !== 'table_cell' && c.kind !== 'mcq' && c.kind !== 'clinical_scenario'
  )
  const picked = shuffle(pool).slice(0, QUICK_CHECK_SIZE)
  const allBacks = cards.map((c) => c.back)
  return picked.map((card) => {
    const distractorPool = allBacks.filter((b) => b !== card.back)
    const distractors = shuffle(distractorPool).slice(0, 3)
    const options = shuffle([card.back, ...distractors])
    return { card, options, correctIndex: options.indexOf(card.back) }
  })
}

// v1.3: one row in the "Add figure images" panel -- a figure the chapter
// note references that has no uploaded image yet, with its own file picker
// so the reader can go through several one by one.
function MissingFigureRow({
  figureKey,
  file,
  caption,
  onUpload,
}: {
  figureKey: string
  file: string
  caption: string
  onUpload: (figureKey: string, file: File) => Promise<void>
}) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFile(picked: File) {
    setUploading(true)
    setError(null)
    try {
      await onUpload(figureKey, picked)
    } catch (err) {
      setError(describeError(err, 'Upload failed'))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="figrow">
      <div>
        <b>{file.split('/').pop() ?? file}</b>
        {caption && <span className="np-small"> · {caption}</span>}
        {error && <span className="bookfig-err"> · {error}</span>}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const picked = e.target.files?.[0]
          e.target.value = ''
          if (picked) void handleFile(picked)
        }}
      />
      <button type="button" className="np-btn ghost sm" disabled={uploading} onClick={() => inputRef.current?.click()}>
        {uploading ? 'Uploading…' : 'Add image'}
      </button>
    </div>
  )
}

// All missing figures in one go: a .zip (or several images) matched by file name.
function BulkFigureUpload({
  figures,
  onUpload,
}: {
  figures: Array<{ id: string; file: string }>
  onUpload: (figureKey: string, file: File) => Promise<void>
}) {
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFiles(picked: File[]) {
    setError(null)
    setProgress('در حال خواندن فایل…')
    try {
      const pairs = matchFigureFiles(figures, await collectFigureFiles(picked))
      if (pairs.length === 0) throw new Error('هیچ عکسی با نام عکس‌های این فصل پیدا نشد')
      for (const [i, { figure, file }] of pairs.entries()) {
        setProgress(`در حال آپلود ${i + 1} از ${pairs.length}…`)
        await onUpload(figure.id, file)
      }
    } catch (err) {
      setError(describeError(err, 'آپلود عکس‌ها کامل نشد؛ دوباره همان فایل را انتخاب کنید'))
    } finally {
      setProgress(null)
    }
  }

  return (
    <div className="np-fa" dir="rtl" style={{ display: 'grid', gap: 6 }}>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".zip,application/zip"
        style={{ display: 'none' }}
        onChange={(e) => {
          const picked = [...(e.target.files ?? [])]
          e.target.value = ''
          if (picked.length > 0) void handleFiles(picked)
        }}
      />
      <button type="button" className="np-btn sm" style={{ minHeight: 44 }} disabled={progress !== null} onClick={() => inputRef.current?.click()}>
        {progress ?? 'افزودن همهٔ عکس‌ها با هم (zip)'}
      </button>
      <span className="np-small">عکس‌ها با کیفیت اصلی و بدون فشرده‌سازی ذخیره می‌شوند.</span>
      {error && <p className="form-error">{error}</p>}
    </div>
  )
}

export function ReaderPage() {
  const { id } = useParams<{ id: string }>()
  const { open: openAssistant } = useAssistant()
  const navigate = useNavigate()
  const [chapter, setChapter] = useState<LibraryChapter | null>(null)
  useBreadcrumbTitle(chapter?.title)
  const [bookTitle, setBookTitle] = useState<string | null>(null)
  const [bookCover, setBookCover] = useState<string | null>(null)
  const [bookKind, setBookKind] = useState<string | null>(null)
  const [sourceChapterId, setSourceChapterId] = useState<string | null>(null)
  const chapterBookId = chapter?.bookId ?? null
  useEffect(() => {
    if (!chapterBookId) return
    let cancelled = false
    getLibraryBook(chapterBookId)
      .then((book) => {
        if (cancelled) return
        setBookTitle(book ? [book.title, book.edition].filter(Boolean).join(' · ') : null)
        setBookCover(book ? getBookCover(book.title) : null)
        setBookKind(book?.kind ?? null)
        setSourceChapterId(book?.sourceChapterId ?? null)
      })
      .catch(() => {
        if (!cancelled) {
          setBookTitle(null)
          setBookCover(null)
          setBookKind(null)
          setSourceChapterId(null)
        }
      })
    return () => {
      cancelled = true
    }
  }, [chapterBookId])
  const [cards, setCards] = useState<LibraryCard[]>([])
  const [highlights, setHighlights] = useState<LibraryHighlight[]>([])
  const [figureUrls, setFigureUrls] = useState<Record<string, string>>({})
  const [figureRecords, setFigureRecords] = useState<LibraryChapterFigure[]>([])
  const [linkedTopics, setLinkedTopics] = useState<AcademyTopic[]>([])
  const [linkedPatients, setLinkedPatients] = useState<Patient[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [chapterNumberToId, setChapterNumberToId] = useState<Record<number, string>>({})
  const [offlineFallback, setOfflineFallback] = useState(false)

  // v1.4: a chapter with chapter_part imports (see NEPHRON_CHAPTER_FORMAT.md
  // section 7) holds several independent notes here instead of one on the
  // chapter itself; empty for every chapter that only ever got a legacy
  // single-note import, which keeps reading chapter.note directly below.
  const [parts, setParts] = useState<LibraryChapterPart[]>([])
  const [selectedPartId, setSelectedPartId] = useState<string | null>(null)
  const selectedPart = parts.find((p) => p.id === selectedPartId) ?? null

  const [quickCheck, setQuickCheck] = useState<QuickCheckQuestion[]>([])
  const [qcIndex, setQcIndex] = useState(0)
  const [qcAnswer, setQcAnswer] = useState<number | null>(null)

  const [importing, setImporting] = useState(false)
  const [reviewQueue, setReviewQueue] = useState<string[] | null>(null)
  const [reviewIndex, setReviewIndex] = useState(0)
  const [pendingQuestions, setPendingQuestions] = useState<BoardQuestion[]>([])
  const [suggesting, setSuggesting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [figurePanelOpen, setFigurePanelOpen] = useState(false)

  const articleRef = useRef<HTMLDivElement>(null)
  const [focusMode, setFocusMode] = useState(false)
  const exitFocus = useCallback(() => setFocusMode(false), [])
  // English chapters: original text or the right-to-left Persian view.
  const [viewFa, setViewFa] = useState<boolean>(() => new URLSearchParams(window.location.search).get('lang') === 'fa')
  // Reader text size (A− / A+), remembered on this device.
  const [textScale, setTextScale] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem(TEXT_SCALE_KEY))
      return v >= TEXT_SCALE_MIN && v <= TEXT_SCALE_MAX ? v : 1
    } catch {
      return 1
    }
  })
  function changeTextScale(delta: number) {
    setTextScale((prev) => {
      const next = Math.min(TEXT_SCALE_MAX, Math.max(TEXT_SCALE_MIN, Math.round((prev + delta) * 10) / 10))
      try {
        window.localStorage.setItem(TEXT_SCALE_KEY, String(next))
      } catch {
        // ignore storage errors
      }
      return next
    })
  }
  const bottomSentinelRef = useRef<HTMLDivElement>(null)
  const furthestSectionIndexRef = useRef(-1)
  const [furthestSectionIndex, setFurthestSectionIndex] = useState(-1)
  const [currentSectionIndex, setCurrentSectionIndex] = useState(-1)
  const selectedPartIdRef = useRef<string | null>(null)
  selectedPartIdRef.current = selectedPartId
  const [targetRetention, setTargetRetention] = useState(DEFAULT_REQUEST_RETENTION)
  // v1.6 (section 10.4): this chapter's board_questions, for ChapterProse's
  // reverse-link "🧩 n" badges; the settings toggle that can hide them.
  const [chapterBoardQuestions, setChapterBoardQuestions] = useState<BoardQuestion[]>([])
  const [showQuestionBadges, setShowQuestionBadges] = useState(true)

  // The note actually being read -- the selected part's, if this chapter
  // has parts, otherwise the chapter's own (the v1-v1.3 behavior, for every
  // chapter that only ever got a legacy single-note import).
  const activeNote = selectedPart ? selectedPart.note : chapter?.note
  const activeReadingPct = selectedPart ? selectedPart.readingPct : (chapter?.readingPct ?? 0)
  const activeStatus = selectedPart ? selectedPart.status : chapter?.status

  const sections = useMemo(() => parseSections(activeNote), [activeNote])

  // today's pages (all chapters) for the reading-goal bar of the study plan
  const [todayPages, setTodayPages] = useState<number | null>(null)
  useEffect(() => {
    const today = localIsoDate()
    listReadingLog(2)
      .then((log) => setTodayPages(log.find((l) => l.logDate === today)?.pagesRead ?? 0))
      .catch(() => setTodayPages(null))
  }, [])

  // v1.3: every `.figure` the chapter note references, vs. the ones that
  // actually have an uploaded image (figureUrls) -- the gap is what "Add
  // figure images" lets the reader fill in one by one.
  const noteFigures = useMemo(
    () => splitNoteBlocks(activeNote ?? '').filter((b): b is Extract<NoteBlock, { kind: 'figure' }> => b.kind === 'figure'),
    [activeNote]
  )
  const missingFigures = noteFigures.filter((f) => !figureUrls[f.id])

  // v1.5/v1.6: a deep link into this chapter's note (`…/reader/<id>#<anchor>`,
  // e.g. from a reviewed card's source link, or v1.6's Practice explanations
  // -- section 10.1) -- wait for the note to render, then jump to and flash
  // the target the same way an in-page source link does. v1.6: a chapter
  // with parts (section 7) scatters anchors across several independent part
  // notes, and an anchor id is unique only within the whole chapter, so the
  // target part isn't necessarily the one already selected -- find and
  // switch to whichever part (or the chapter's own note) actually declares
  // this anchor before trying to scroll to it.
  const location = useLocation()
  useEffect(() => {
    const hash = location.hash.replace(/^#/, '')
    if (!hash) return
    if (parts.length > 0) {
      const escaped = hash.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')
      const anchorRe = new RegExp(`\\{#${escaped}(?:\\s|\\})`)
      const holder = parts.find((p) => anchorRe.test(p.note ?? ''))
      if (holder && holder.id !== selectedPartId) {
        selectPart(holder)
        return
      }
    }
    if (!activeNote) return
    const t = window.setTimeout(() => {
      const el = document.getElementById(hash)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.classList.add('anchor-flash')
      window.setTimeout(() => el.classList.remove('anchor-flash'), 1500)
    }, 150)
    return () => window.clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.hash, activeNote, parts, selectedPartId])

  // v1.6 (section 10.1): a Practice source link opens the Reader with
  // `?from=practice` -- show a floating back button that returns to the
  // same Practice question (practiceResume.ts restores its score/position
  // on BoardQuestionsPanel's next mount; this is plain browser-history back,
  // which is what pops back to that mount).
  const backToPractice = new URLSearchParams(location.search).get('from') === 'practice'

  // A 📖 link in the clinical-summary box: reuse the deep-link effect above
  // (it also switches to the part that holds the anchor).
  function handleSummaryJump(id: string) {
    if (location.hash === `#${id}`) {
      const el = document.getElementById(id)
      if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
      el.classList.add('anchor-flash')
      window.setTimeout(() => el.classList.remove('anchor-flash'), 1500)
      return
    }
    navigate({ pathname: location.pathname, search: location.search, hash: id }, { replace: true })
  }

  function markSectionsReadUpTo(idx: number) {
    if (idx <= furthestSectionIndexRef.current) return
    furthestSectionIndexRef.current = idx
    setFurthestSectionIndex(idx)
  }

  function selectPart(part: LibraryChapterPart) {
    if (part.id === selectedPartId) return
    setSelectedPartId(part.id)
    const freshSections = parseSections(part.note)
    const initialIdx = freshSections.findIndex((s) => s.number === part.lastSection)
    furthestSectionIndexRef.current = initialIdx
    setFurthestSectionIndex(initialIdx)
    setCurrentSectionIndex(initialIdx)
  }

  // Renders a chapter's core reading state (note/cards/highlights/figures)
  // from whichever source reload() found -- Supabase or the offline cache --
  // so both paths drive the same section/quick-check setup exactly once.
  async function applyChapterCore(
    chapterRow: LibraryChapter,
    cardRows: LibraryCard[],
    highlightRows: LibraryHighlight[],
    figureRows: LibraryChapterFigure[],
    partRows: LibraryChapterPart[] = []
  ) {
    setChapter(chapterRow)
    setCards(cardRows)
    setHighlights(highlightRows)
    setFigureRecords(figureRows)
    setParts(partRows)
    // Keep whichever part was already open across a reload/re-import; fall
    // back to the first part for a first load.
    const nextPart = partRows.find((p) => p.id === selectedPartIdRef.current) ?? partRows[0] ?? null
    setSelectedPartId(nextPart?.id ?? null)
    const urlEntries = await Promise.all(
      figureRows.map(async (f) => [f.figureKey, await resolveFigureUrl(f.storagePath)] as const)
    )
    setFigureUrls(Object.fromEntries(urlEntries.filter((e): e is [string, string] => e[1] !== null)))
    const initialNote = nextPart ? nextPart.note : chapterRow.note
    const initialLastSection = nextPart ? nextPart.lastSection : chapterRow.lastSection
    const freshSections = parseSections(initialNote)
    const initialIdx = freshSections.findIndex((s) => s.number === initialLastSection)
    furthestSectionIndexRef.current = initialIdx
    setFurthestSectionIndex(initialIdx)
    setCurrentSectionIndex(initialIdx)
    setQuickCheck(buildQuickCheck(cardRows.filter((c) => c.status === 'approved')))
    setQcIndex(0)
    setQcAnswer(null)
  }

  // Read-only offline support for Academy: a successful load caches this
  // chapter's note/cards/highlights/figures (src/lib/offlineCache.ts); if
  // the network fetch then fails (no connection), reload() falls back to
  // that cache instead of leaving the Reader blank. Nothing written while
  // offline (highlights, approvals, FSRS grades) is queued -- the next
  // successful online load just overwrites the cache again.
  async function reload() {
    if (!id) return
    try {
      const [chapterRow, cardRows, highlightRows, topicIds, seeded, figureRows, pendingQuestionRows, partRows, chapterBoardQuestionRows] =
        await Promise.all([
          getLibraryChapter(id),
          listLibraryCardsForChapter(id),
          listLibraryHighlights(id),
          listTopicIdsForChapter(id),
          ensureLibraryBookSeeded().catch(() => null),
          listLibraryChapterFigures(id).catch(() => []),
          listPendingBoardQuestions(id).catch(() => []),
          listLibraryChapterParts(id).catch(() => []),
          listBoardQuestionsForChapter(id).catch(() => []),
        ])
      setOfflineFallback(false)
      setPendingQuestions(pendingQuestionRows)
      setChapterBoardQuestions(chapterBoardQuestionRows)
      if (!chapterRow) {
        setChapter(null)
        setCards([])
        setHighlights([])
        setFigureUrls({})
        setFigureRecords([])
        setParts([])
        return
      }
      await applyChapterCore(chapterRow, cardRows, highlightRows, figureRows, partRows)
      void cacheChapterBundle({ chapterId: id, chapter: chapterRow, cards: cardRows, highlights: highlightRows, figures: figureRows })
      if (seeded) {
        setChapterNumberToId(Object.fromEntries(seeded.chapters.map((c) => [c.chapterNumber, c.id])))
      }
      if (topicIds.length > 0) {
        const allTopics = await listAcademyTopics()
        setLinkedTopics(allTopics.filter((t) => topicIds.includes(t.id)))
        const patientIdSets = await Promise.all(topicIds.map((tid) => listPatientIdsForTopic(tid)))
        const patientIds = Array.from(new Set(patientIdSets.flat()))
        if (patientIds.length > 0) {
          const allPatients = await listPatients()
          setLinkedPatients(allPatients.filter((p) => patientIds.includes(p.id)))
        } else {
          setLinkedPatients([])
        }
      } else {
        setLinkedTopics([])
        setLinkedPatients([])
      }
    } catch (err) {
      const cached = await getCachedChapterBundle(id)
      if (!cached) throw err
      await applyChapterCore(cached.chapter, cached.cards, cached.highlights, cached.figures)
      setChapterNumberToId({})
      setLinkedTopics([])
      setLinkedPatients([])
      setOfflineFallback(true)
    }
  }

  useEffect(() => {
    setLoading(true)
    reload()
      .catch((err) => setError(describeError(err, 'Failed to load chapter')))
      .finally(() => setLoading(false))
    getUserSettings()
      .then((s) => {
        setTargetRetention(s.targetRetention)
        setShowQuestionBadges(s.showParagraphQuestionBadges)
      })
      .catch(() => {
        // keep the default retention if settings fail to load
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  // Track reading progress per section instead of raw scroll fraction: a
  // section only counts as read once the reader scrolls past its heading
  // into the next one (or reaches the end of the article, for the last
  // section) -- not merely because the chapter was imported or opened.
  useEffect(() => {
    // the note's headings only exist once the "Loading…" screen is gone --
    // without `loading` in the deps this ran too early, found no headings and
    // never re-ran, so reading never counted toward today's pages
    if (loading || sections.length === 0) return
    const headingEls = sections
      .map((s) => document.getElementById(s.anchor))
      .filter((el): el is HTMLElement => el !== null)
    if (headingEls.length === 0) return

    const headingObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const idx = headingEls.indexOf(entry.target as HTMLElement)
          if (idx < 0) continue
          setCurrentSectionIndex(idx)
          if (idx > 0) markSectionsReadUpTo(idx - 1)
        }
      },
      { rootMargin: '0px 0px -75% 0px', threshold: 0 }
    )
    headingEls.forEach((el) => headingObserver.observe(el))

    let bottomObserver: IntersectionObserver | null = null
    const sentinel = bottomSentinelRef.current
    if (sentinel) {
      bottomObserver = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting) markSectionsReadUpTo(sections.length - 1)
        },
        { threshold: 0 }
      )
      bottomObserver.observe(sentinel)
    }

    return () => {
      headingObserver.disconnect()
      bottomObserver?.disconnect()
    }
  }, [sections, chapter?.id, loading])

  // Persist the furthest section reached as reading_pct/last_section --
  // never regresses, and logs the equivalent page count toward the daily
  // goal. Targets the selected part's own row when this chapter has parts
  // (each part tracks its own progress independently), otherwise the
  // chapter's, exactly as before v1.4.
  useEffect(() => {
    if (!chapter || sections.length === 0 || furthestSectionIndex < 0) return
    const pct = Math.round(((furthestSectionIndex + 1) / sections.length) * 100)
    if (pct <= activeReadingPct) return
    const lastSection = sections[furthestSectionIndex].number
    const promotesToReading = activeStatus === 'unread'

    // pages for a progress step, rounded cumulatively so many small sections
    // still add up (rounding each step alone could log 0 every time)
    const pagesAt = (p: number, total: number) => Math.round((p / 100) * total)
    const logDelta = (deltaPages: number) => {
      if (deltaPages > 0)
        return logPagesRead(deltaPages).then(() => setTodayPages((n) => (n === null ? n : n + deltaPages)))
    }

    if (selectedPart) {
      const prevPct = selectedPart.readingPct
      // a part has no page count of its own: share the chapter's pages evenly
      const partPages = chapter.pages && parts.length ? chapter.pages / parts.length : 0
      const partDelta = partPages ? pagesAt(pct, partPages) - pagesAt(prevPct, partPages) : 0
      updateLibraryChapterPart(selectedPart.id, {
        readingPct: pct,
        lastSection,
        status: promotesToReading ? 'reading' : undefined,
      })
        .then((updated) => {
          setParts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
          return logDelta(partDelta)
        })
        .catch(() => {
          // best-effort — reading progress isn't critical path
        })
      return
    }

    const deltaPages = chapter.pages ? pagesAt(pct, chapter.pages) - pagesAt(chapter.readingPct, chapter.pages) : 0
    updateLibraryChapter(chapter.id, {
      readingPct: pct,
      lastSection,
      status: promotesToReading ? 'reading' : undefined,
    })
      .then((updated) => {
        setChapter(updated)
        return logDelta(deltaPages)
      })
      .catch(() => {
        // best-effort — reading progress isn't critical path
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [furthestSectionIndex])

  async function handleMakeCard(payload: MakeCardPayload) {
    if (!id) return
    try {
      const card = await addLibraryCard({
        chapterId: id,
        kind: 'cloze',
        front: payload.front,
        back: payload.back,
        options: null,
        sectionNumber: payload.sectionNumber,
        page: chapter?.startPage ?? null,
        sourceText: payload.sourceText,
        patientId: null,
      })
      setCards((prev) => [...prev, card])
      setMessage(`Card added: …${payload.sourceText.length > 28 ? payload.sourceText.slice(0, 28) + '…' : payload.sourceText}…`)
      setTimeout(() => setMessage(null), 2400)
    } catch (err) {
      setError(describeError(err, 'Failed to create card'))
    }
  }

  async function handleHighlight(payload: { sectionNumber: string | null; text: string }) {
    if (!id) return
    try {
      const h = await addLibraryHighlight({ chapterId: id, sectionNumber: payload.sectionNumber, kind: 'highlight', text: payload.text, noteText: null })
      setHighlights((prev) => [...prev, h])
    } catch (err) {
      setError(describeError(err, 'Failed to save highlight'))
    }
  }

  async function handleMakeCardsFromTable(payload: MakeCardsFromTablePayload) {
    if (!id) return
    try {
      const created = await addLibraryCards(
        payload.cards.map((c) => ({
          chapterId: id,
          kind: 'table_cell' as const,
          front: c.front,
          back: c.back,
          options: null,
          sectionNumber: payload.sectionNumber,
          page: chapter?.startPage ?? null,
          sourceText: null,
          patientId: null,
        }))
      )
      setCards((prev) => [...prev, ...created])
      setMessage(`${created.length} cards from table`)
      setTimeout(() => setMessage(null), 2400)
    } catch (err) {
      setError(describeError(err, 'Failed to create cards'))
    }
  }

  // "Import note" takes a single file: the .md itself, or a .zip holding
  // the .md plus a figures/ folder. A plain .md with no bundled images
  // leaves its figures to the separate "Add figure images" flow below --
  // that single-file, single-purpose picker is the one that reliably opens
  // on mobile; the earlier version that asked for a combined multi-select
  // of the .md with its image files at once did not (iOS Safari in
  // particular can route a multi-select accept list that mixes extensions
  // and image types straight to the Photos picker, with no way to also
  // reach the .md in Files), so it was dropped in favor of this plus the
  // per-figure uploader.
  async function handleImportFile(file: File) {
    setImporting(true)
    setError(null)
    try {
      let raw: string
      let images: ChapterNoteImageInput[] = []

      if (file.name.toLowerCase().endsWith('.zip')) {
        const zip = await JSZip.loadAsync(file)
        const entries = Object.values(zip.files).filter((f) => !f.dir)
        const mdEntry = entries.find((f) => f.name.toLowerCase().endsWith('.md'))
        if (!mdEntry) throw new Error('Zip has no .md file')
        raw = await mdEntry.async('text')
        const imageEntries = entries.filter((f) => IMAGE_EXT_RE.test(f.name))
        images = await Promise.all(
          imageEntries.map(async (entry) => {
            const blob = await entry.async('blob')
            const filename = entry.name.split('/').pop() ?? entry.name
            return { filename, file: new File([blob], filename, { type: blob.type }) }
          })
        )
      } else {
        raw = await file.text()
      }

      const result = await importChapterNote(raw, images)
      let msg = result.part
        ? `Imported note · chapter ${result.chapter.chapterNumber} part ${result.part.partNumber} · ${result.suggestedCardCount} suggested cards`
        : `Imported note · chapter ${result.chapter.chapterNumber} · ${result.suggestedCardCount} suggested cards`
      if (result.missingFigures.length > 0) {
        msg += ` · missing figure${result.missingFigures.length > 1 ? 's' : ''}: ${result.missingFigures.join(', ')} — use "Add figure images"`
      }
      setMessage(msg)
      setTimeout(() => setMessage(null), 5000)
      await reload()
    } catch (err) {
      setError(describeError(err, 'Failed to import chapter note'))
    } finally {
      setImporting(false)
    }
  }

  // v1.3: uploads one figure's image (from the per-figure "Add image" button
  // on a missing-figure card, the "Add figure images" panel, or "Replace
  // image" on an existing figure) and shows it immediately -- no re-import
  // needed. addLibraryChapterFigure upserts by (chapter, figureKey), so a
  // replace overwrites the same storage path/row in place rather than
  // duplicating. Errors are surfaced by the caller (FigureCard /
  // MissingFigureRow own their upload state), not here.
  async function handleUploadFigure(figureKey: string, file: File) {
    if (!chapter) return
    const caption = noteFigures.find((f) => f.id === figureKey)?.caption ?? null
    const figure = await addLibraryChapterFigure(chapter.id, chapter.chapterNumber, figureKey, caption, file)
    // The offline cache never expires on its own -- without evicting it
    // first, a replace would keep showing the old image (resolveFigureUrl
    // returns the cached blob before ever touching storage).
    await evictCachedFigure(figure.storagePath)
    const url = await resolveFigureUrl(figure.storagePath)
    if (url) setFigureUrls((prev) => ({ ...prev, [figureKey]: url }))
    setFigureRecords((prev) => (prev.some((f) => f.figureKey === figureKey) ? prev.map((f) => (f.figureKey === figureKey ? figure : f)) : [...prev, figure]))
  }

  // "Remove image": deletes the storage file and the figure row, evicts the
  // cached blob, and drops it from figureUrls -- ChapterProse then renders
  // that block as a "Missing figure" card again (the note's `.figure`
  // reference itself is untouched, so "Add image" still works afterward).
  async function handleRemoveFigure(figureKey: string) {
    const record = figureRecords.find((f) => f.figureKey === figureKey)
    if (!record) return
    await deleteChapterFigureFile(record.storagePath)
    await deleteLibraryChapterFigure(record.id)
    await evictCachedFigure(record.storagePath)
    setFigureUrls((prev) => {
      const next = { ...prev }
      delete next[figureKey]
      return next
    })
    setFigureRecords((prev) => prev.filter((f) => f.figureKey !== figureKey))
  }

  // Step 4: asks the suggest-chapter-content Edge Function for new
  // AI-suggested board questions/flashcards/high-yield points for this
  // chapter. Everything it writes lands pending/suggested -- reload()
  // picks up the new pending board questions here, and the new suggested
  // library_cards flow into the existing suggested-cards review below
  // (tagged source: 'ai_suggested', same approve/reject actions).
  async function handleSuggestWithAi() {
    if (!chapter) return
    setSuggesting(true)
    try {
      const result = await requestChapterSuggestions(chapter.id)
      setMessage(`AI suggested ${result.questions} questions · ${result.flashcards} flashcards · ${result.highYield} high-yield points — review below`)
      setTimeout(() => setMessage(null), 6000)
      await reload()
    } catch (err) {
      setError(describeError(err, 'Failed to generate AI suggestions'))
    } finally {
      setSuggesting(false)
    }
  }

  async function handleApproveQuestionSuggestion(questionId: string) {
    try {
      await approveBoardQuestionSuggestion(questionId)
      setPendingQuestions((prev) => prev.filter((q) => q.id !== questionId))
    } catch (err) {
      setError(describeError(err, 'Failed to approve question'))
    }
  }

  async function handleRejectQuestionSuggestion(questionId: string) {
    try {
      await rejectBoardQuestionSuggestion(questionId)
      setPendingQuestions((prev) => prev.filter((q) => q.id !== questionId))
    } catch (err) {
      setError(describeError(err, 'Failed to reject question'))
    }
  }

  async function handleApproveAllSuggested(cardIds: string[]) {
    try {
      await approveLibraryCards(cardIds)
      setCards((prev) => prev.map((c) => (cardIds.includes(c.id) ? { ...c, status: 'approved' } : c)))
      setMessage(`${cardIds.length} cards approved`)
      setTimeout(() => setMessage(null), 2400)
    } catch (err) {
      setError(describeError(err, 'Failed to approve cards'))
    }
  }

  function handleReviewSuggestedOneByOne(cardIds: string[]) {
    setReviewQueue(cardIds)
    setReviewIndex(0)
  }

  async function handleReviewDecision(approve: boolean) {
    if (!reviewQueue) return
    const cardId = reviewQueue[reviewIndex]
    if (approve) {
      try {
        const updated = await approveLibraryCard(cardId)
        setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
      } catch (err) {
        setError(describeError(err, 'Failed to approve card'))
      }
    }
    if (reviewIndex + 1 < reviewQueue.length) {
      setReviewIndex((i) => i + 1)
    } else {
      setReviewQueue(null)
      setReviewIndex(0)
    }
  }

  function handleQcAnswer(optionIndex: number) {
    setQcAnswer(optionIndex)
    const q = quickCheck[qcIndex]
    const correct = optionIndex === q.correctIndex
    const next = scheduleFsrs(q.card, correct ? 'good' : 'again', new Date(), targetRetention)
    void updateLibraryCardFsrs(q.card.id, next.next).then((updated) => {
      setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
    })
  }

  function handleQcNext() {
    setQcIndex((i) => i + 1)
    setQcAnswer(null)
  }

  // v1.6 (section 10.4): the "🧩 n" badge's bottom sheet answers a question
  // in place -- same two write paths Practice/Quick check already use, just
  // triggered from inside ChapterProse instead.
  function handleRecordBoardAttempt(questionId: string, isCorrect: boolean, selectedIndex: number) {
    void addBoardQuestionAttempt({ questionId, selectedIndex, isCorrect }).catch((err) => {
      setError(describeError(err, 'Failed to record attempt'))
    })
  }

  function handleGradeCard(cardId: string, correct: boolean) {
    const card = cards.find((c) => c.id === cardId)
    if (!card) return
    const next = scheduleFsrs(card, correct ? 'good' : 'again', new Date(), targetRetention)
    void updateLibraryCardFsrs(card.id, next.next).then((updated) => {
      setCards((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
    })
  }

  function handleOpenInPractice(chapterId: string) {
    navigate(`/study?tab=boardQuestions&chapterId=${chapterId}`)
  }

  async function handleFinishChapter(rating: FsrsRating) {
    if (!chapter) return
    try {
      const results = await Promise.all(
        cards
          .filter((c) => c.status === 'approved')
          .map(async (c) => {
            const next = scheduleFsrs(c, rating, new Date(), targetRetention)
            return updateLibraryCardFsrs(c.id, next.next)
          })
      )
      const byId = new Map(results.map((c) => [c.id, c]))
      setCards((prev) => prev.map((c) => byId.get(c.id) ?? c))
    } catch (err) {
      setError(describeError(err, 'Failed to update cards'))
    }
  }

  async function handleExportChapter() {
    if (!chapter) return
    const text = buildChapterExport({ chapter, parts, bookTitle })
    const name = chapterExportFileName(bookTitle, chapter.chapterNumber, chapter.title)
    try {
      const result = await shareOrDownloadText(name, text)
      if (result === 'downloaded') setMessage(`فایل «${name}» دانلود شد.`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Export failed')
    }
  }

  async function handleMarkRead() {
    if (!chapter) return
    try {
      const scored = cards.filter((c) => c.status === 'approved')
      const allMastered = scored.length > 0 && scored.every((c) => isCardMastered(c))
      const nextStatus = allMastered ? 'mastered' : scored.length > 0 ? 'carded' : 'read'
      if (selectedPart) {
        const updated = await updateLibraryChapterPart(selectedPart.id, { status: nextStatus, readingPct: 100 })
        setParts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)))
        return
      }
      const updated = await updateLibraryChapter(chapter.id, { status: nextStatus, readingPct: 100 })
      setChapter(updated)
    } catch (err) {
      setError(describeError(err, 'Failed to update chapter'))
    }
  }

  const minutesLeft = useMemo(() => estimateMinutesLeft(activeNote, activeReadingPct), [activeNote, activeReadingPct])
  const approvedCards = cards.filter((c) => c.status === 'approved')
  const suggestedCount = cards.length - approvedCards.length
  const dueCount = approvedCards.filter((c) => c.reps > 0 && new Date(c.due) <= new Date()).length
  const newCount = approvedCards.filter((c) => c.reps === 0).length
  const masteredCount = approvedCards.filter((c) => isCardMastered(c)).length
  const masteryPct = approvedCards.length > 0 ? Math.round((masteredCount / approvedCards.length) * 100) : null

  if (!id) return null
  if (loading) return <NephronLoader />
  // Once the chapter has loaded once, a later action failure (import,
  // approve, etc.) is shown as an inline banner below instead of replacing
  // the whole page -- only an error before any chapter ever loaded is fatal.
  if (error && !chapter) return <p className="form-error">{error}</p>
  if (!chapter) return <p className="empty-state">Chapter not found.</p>

  return (
    <div className="np-page">
      {backToPractice && (
        <button type="button" className="anchor-back" onClick={() => navigate(-1)}>
          ↩ بازگشت به سؤال
        </button>
      )}
      <div className="rd">
        <header className="rhead np-fade">
          <div className="rh-top">
            <nav className="crumb" aria-label="Breadcrumb">
              <Link to="/academy">Library</Link>
              <span>›</span>
              <span>
                Part {chapter.partRoman} · {chapter.partTitle}
              </span>
            </nav>
            <div className="rh-actions">
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.zip"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) void handleImportFile(file)
                }}
              />
              <button
                type="button"
                className="np-btn ghost sm"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
                title="Select the .md file, or a .zip with the .md and its figures/ images"
              >
                {importing ? 'Importing…' : 'Import note'}
              </button>
              {noteFigures.length > 0 && missingFigures.length > 0 && (
                <button
                  type="button"
                  className="np-btn ghost sm"
                  onClick={() => setFigurePanelOpen((v) => !v)}
                  title="Upload the missing figure images, all at once from a .zip or one by one"
                >
                  Add figure images ({missingFigures.length})
                </button>
              )}
              <button
                type="button"
                className="np-btn ghost sm"
                disabled={suggesting}
                onClick={() => void handleSuggestWithAi()}
                title="Generate AI-suggested questions/flashcards/high-yield points for this chapter -- all go to review before counting anywhere"
              >
                {suggesting ? 'Generating…' : 'Suggest with AI'}
              </button>
            </div>
          </div>
          <div className="rh-hero">
            {bookCover && <img className="rh-cover" src={bookCover} alt={bookTitle ?? ''} />}
            <div className="rh-id">
              {bookTitle && (
                <div className="rh-book" dir="auto" title={bookTitle}>
                  {bookTitle}
                </div>
              )}
              <span className="rh-ch">CH {chapter.chapterNumber}</span>
              <h1>{chapter.title}</h1>
              <div className="rmeta">
                {chapter.startPage != null && chapter.endPage != null && (
                  <span className="chip2">
                    p. {chapter.startPage}–{chapter.endPage} · {chapter.pages} pp
                  </span>
                )}
                <span className="chip2">
                  <CalendarIcon width={14} height={14} />≈ {minutesLeft} min left
                </span>
                {approvedCards.length > 0 && (
                  <span className="chip2" style={{ color: '#5131B5', borderColor: '#E2D9FB' }}>
                    <QuizIcon width={14} height={14} />
                    {approvedCards.length} cards · {dueCount} due
                  </span>
                )}
                {suggestedCount > 0 && (
                  <span className="chip2" style={{ color: '#5131B5', borderColor: '#E2D9FB' }}>
                    {suggestedCount} suggested · {approvedCards.length} approved
                  </span>
                )}
                {pendingQuestions.length > 0 && (
                  <span className="chip2" style={{ color: '#93590B', borderColor: '#F3E0B8' }}>
                    {pendingQuestions.length} AI question{pendingQuestions.length > 1 ? 's' : ''} awaiting review
                  </span>
                )}
                {masteryPct != null && (
                  <span className="chip2" style={{ color: '#17663A', borderColor: '#CDEBD9' }}>
                    Mastery {masteryPct}%
                  </span>
                )}
                {chapter.noteFormat && (
                  <span className="chip2" style={{ color: '#0B6670', borderColor: '#CDEBE7' }}>
                    Imported note · {chapter.language ?? 'fa'}
                  </span>
                )}
              </div>
            </div>
          </div>
          <div className="pc-ai-chips reader rh-ai" dir="rtl">
            {chapter.language === 'en' && (
              <button
                type="button"
                className="pc-ai-chip wide"
                onClick={() => openAssistant({ mode: 'study', chapterId: chapter.id, prompt: TRANSLATE_CHAPTER_PROMPT, autoSend: true })}
              >
                🔤 ترجمهٔ فارسی بخش‌به‌بخش
              </button>
            )}
            {['خلاصه + نقشه ذهنی', '۵ سؤال بورد و تصحیح', 'تله‌ها', 'سناریوی بالینی'].map((label, i) => (
              <button
                key={label}
                type="button"
                className="pc-ai-chip"
                onClick={() => openAssistant({ mode: 'study', chapterId: chapter.id, prompt: STUDY_CHIPS[i], autoSend: true })}
              >
                ✨ {label}
              </button>
            ))}
          </div>
          <div className="rh-tools">
            <button type="button" className="rd-focus-btn np-fa" onClick={() => setFocusMode(true)}>
              🎯 حالت تمرکز
            </button>
            {chapter.language === 'en' && (
              <div className="seg rd-lang" role="group" aria-label="Language">
                <button type="button" className={!viewFa ? 'on' : ''} onClick={() => setViewFa(false)}>
                  English
                </button>
                <button type="button" className={viewFa ? 'on' : ''} onClick={() => setViewFa(true)}>
                  فارسی (راست‌چین)
                </button>
              </div>
            )}
            <div className="rd-size" role="group" aria-label="Text size">
              <button type="button" onClick={() => changeTextScale(-0.1)} disabled={textScale <= TEXT_SCALE_MIN} aria-label="Smaller text">
                A−
              </button>
              <span>{Math.round(textScale * 100)}%</span>
              <button type="button" onClick={() => changeTextScale(0.1)} disabled={textScale >= TEXT_SCALE_MAX} aria-label="Larger text">
                A+
              </button>
            </div>
          </div>
          <div className="prog" aria-label={`${activeReadingPct}% read`}>
            <i style={{ width: `${activeReadingPct}%` }} />
          </div>
          {currentSectionIndex >= 0 && currentSectionIndex > furthestSectionIndex && (
            <button
              type="button"
              className="np-btn ghost"
              style={{ fontSize: 12, padding: '4px 10px', alignSelf: 'flex-start' }}
              onClick={() => markSectionsReadUpTo(currentSectionIndex)}
            >
              Mark section {sections[currentSectionIndex]?.number} read
            </button>
          )}
        </header>

        {parts.length > 0 && (
          <div className="chapter-parts np-fade" role="tablist" aria-label="Chapter parts">
            {parts.map((p) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                aria-selected={p.id === selectedPartId}
                className={p.id === selectedPartId ? 'on' : undefined}
                onClick={() => selectPart(p)}
              >
                بخش {p.partNumber}
                {p.title ? `: ${p.title}` : ''}
              </button>
            ))}
          </div>
        )}

        {sections.length > 0 && (
          <>
            <nav className="toc np-fade" aria-label="Sections">
              <h2>Sections</h2>
              {sections.map((s, i) => (
                <a key={s.number} href={`#${s.anchor}`} className={i === currentSectionIndex ? 'now' : undefined}>
                  <span className="n">{s.number}</span>
                  <span className="np-fa" dir="rtl">
                    {s.title}
                  </span>
                  <span className="st">{i <= furthestSectionIndex ? '✓' : ''}</span>
                </a>
              ))}
              {quickCheck.length > 0 && (
                <div style={{ borderTop: '1px solid #EDF1F7', marginTop: 8, paddingTop: 8 }}>
                  <a href="#qc">
                    <span className="n">✓</span>
                    <span>Quick check</span>
                    <span />
                  </a>
                </div>
              )}
            </nav>
            <nav className="tocchips" aria-label="Sections">
              {sections.map((s) => (
                <a key={s.number} href={`#${s.anchor}`} dir="rtl">
                  <b style={{ fontFamily: "'Plus Jakarta Sans',sans-serif" }}>{s.number}</b> {s.title}
                </a>
              ))}
              {quickCheck.length > 0 && <a href="#qc">✓ Quick check</a>}
            </nav>
          </>
        )}

        {!selectedPart && (
          <ReadingGoalBar
            chapterId={chapter.id}
            startPage={chapter.startPage}
            endPage={chapter.endPage}
            pages={chapter.pages}
            sections={sections}
            currentSectionIndex={currentSectionIndex}
            furthestSectionIndex={furthestSectionIndex}
            todayPages={todayPages}
            target={targetsForWeek(weekIndexFor(localIsoDate())).pages}
          />
        )}

        {focusMode && (
          <FocusBar
            onExit={exitFocus}
            onSmaller={() => changeTextScale(-0.1)}
            onLarger={() => changeTextScale(0.1)}
            canSmaller={textScale > TEXT_SCALE_MIN}
            canLarger={textScale < TEXT_SCALE_MAX}
          />
        )}

        <div className="stack">
          <SelectionAsk containerRef={articleRef} chapterId={chapter.id} />
          {!focusMode && cards.some((c) => c.status === 'approved') && (
            <Link className="np-btn np-fa" dir="rtl" to={`/academy/flashcards/${chapter.id}`}>
              🃏 فلش‌کارت و آزمون این فصل
            </Link>
          )}
          {!focusMode && bookKind !== null && bookKind !== 'conference' && <ChapterSlidesPanel key={chapter.id} chapterId={chapter.id} />}
          {!focusMode && bookKind === 'conference' && sourceChapterId && (
            <Link className="np-btn ghost sm np-fa" dir="rtl" style={{ minHeight: 44, justifySelf: 'end', alignSelf: 'flex-end' }} to={`/academy/reader/${sourceChapterId}`}>
              📖 رفتن به فصل کتاب
            </Link>
          )}
          <article className={chapter.language === 'en' && !viewFa ? 'art-card np-fade prose-en' : 'art-card np-fade'} ref={articleRef} style={{ '--prose-scale': textScale } as CSSProperties}>
            {offlineFallback && (
              <p className="np-small" style={{ color: '#93590B', background: '#FDF0D5', padding: '8px 12px', borderRadius: 10 }}>
                Offline — showing the last downloaded version of this chapter. Import, approving cards, and new figures need a
                connection.
              </p>
            )}
            {error && (
              <p className="form-error" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <span>{error}</span>
                <button type="button" className="np-btn ghost sm" onClick={() => setError(null)}>
                  Dismiss
                </button>
              </p>
            )}
            {message && <p className="patient-meta">{message}</p>}
            {chapter.language === 'en' && viewFa ? (
              <div className="prose" style={{ maxWidth: 760 }}>
                <TranslatedChapter chapterId={chapter.id} />
              </div>
            ) : activeNote ? (
              <ChapterProse
                note={activeNote}
                cards={cards}
                highlights={highlights}
                onMakeCard={handleMakeCard}
                onHighlight={handleHighlight}
                onMakeCardsFromTable={handleMakeCardsFromTable}
                onApproveAllSuggested={(ids) => void handleApproveAllSuggested(ids)}
                onReviewSuggestedOneByOne={handleReviewSuggestedOneByOne}
                chapterNumberToId={chapterNumberToId}
                figures={figureUrls}
                onUploadFigure={handleUploadFigure}
                onRemoveFigure={handleRemoveFigure}
                boardQuestions={chapterBoardQuestions}
                showQuestionBadges={showQuestionBadges}
                onRecordBoardAttempt={handleRecordBoardAttempt}
                onGradeCard={handleGradeCard}
                onOpenInPractice={handleOpenInPractice}
              />
            ) : (
              <p className="empty-state">No content written for this chapter yet.</p>
            )}
            {chapter?.clinicalSummary && <ClinicalSummaryBox summary={chapter.clinicalSummary} onJump={handleSummaryJump} />}
            <div ref={bottomSentinelRef} style={{ height: 1 }} />
          </article>

          {figurePanelOpen && missingFigures.length > 0 && (
            <section className="np-card np-fade" style={{ gap: 12 }}>
              <div className="np-head">
                <h2>Add figure images</h2>
                <span className="np-small">{missingFigures.length} missing</span>
              </div>
              <BulkFigureUpload figures={missingFigures} onUpload={handleUploadFigure} />
              {missingFigures.map((f) => (
                <MissingFigureRow key={f.id} figureKey={f.id} file={f.file} caption={f.caption} onUpload={handleUploadFigure} />
              ))}
            </section>
          )}

          {reviewQueue && (
            <section className="np-card np-fade" style={{ gap: 12 }}>
              <div className="np-head">
                <h2>Review suggested cards</h2>
                <span className="np-small">
                  {reviewIndex + 1} / {reviewQueue.length}
                </span>
              </div>
              {(() => {
                const card = cards.find((c) => c.id === reviewQueue[reviewIndex])
                if (!card) return <p className="empty-state">Card not found.</p>
                return (
                  <>
                    <p dir="rtl" style={{ lineHeight: 1.9 }}>
                      {card.front}
                    </p>
                    <p dir="rtl" className="np-small" style={{ lineHeight: 1.7 }}>
                      {card.back}
                    </p>
                  </>
                )
              })()}
              <div className="endrow">
                <button type="button" className="np-btn ghost" onClick={() => void handleReviewDecision(false)}>
                  Skip
                </button>
                <button type="button" className="np-btn" onClick={() => void handleReviewDecision(true)}>
                  Approve
                </button>
              </div>
            </section>
          )}

          {pendingQuestions.length > 0 && (
            <section className="np-card np-fade" style={{ gap: 12 }}>
              <div className="np-head">
                <h2>AI-suggested questions</h2>
                <span className="np-small">{pendingQuestions.length} awaiting review</span>
              </div>
              {pendingQuestions.map((q) => (
                <div key={q.id} style={{ borderTop: '1px solid #EDF1F7', paddingTop: 12 }}>
                  <p dir="rtl" style={{ lineHeight: 1.9, whiteSpace: 'pre-line' }}>
                    {q.question}
                  </p>
                  <ul dir="rtl" className="np-small" style={{ lineHeight: 1.7, paddingInlineStart: 18 }}>
                    {q.options.map((o, i) => (
                      <li key={i} style={i === q.correctIndex ? { fontWeight: 700, color: '#17663A' } : undefined}>
                        {o}
                      </li>
                    ))}
                  </ul>
                  {q.explanation && (
                    <p dir="rtl" className="np-small" style={{ color: '#5B6B82' }}>
                      {q.explanation}
                    </p>
                  )}
                  <div className="endrow">
                    <button type="button" className="np-btn ghost sm" onClick={() => void handleRejectQuestionSuggestion(q.id)}>
                      Reject
                    </button>
                    <button type="button" className="np-btn sm" onClick={() => void handleApproveQuestionSuggestion(q.id)}>
                      Approve
                    </button>
                  </div>
                </div>
              ))}
            </section>
          )}

          {quickCheck.length > 0 && qcIndex < quickCheck.length && (
            <section className="qc np-fade" id="qc">
              <div className="head" style={{ position: 'relative' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span className="eyebrow" style={{ color: '#B9A6F5' }}>
                    QUICK CHECK
                  </span>
                  <h2>
                    Question {qcIndex + 1} of {quickCheck.length}
                  </h2>
                </div>
                <div className="qdots">
                  {quickCheck.map((_, i) => (
                    <i key={i} className={i === qcIndex ? 'on' : ''} />
                  ))}
                </div>
              </div>
              <p className="qq" dir="rtl">
                {quickCheck[qcIndex].card.front.replace(/_____/g, '؟')}
              </p>
              <div className="opts" dir="rtl">
                {quickCheck[qcIndex].options.map((opt, i) => (
                  <button
                    key={i}
                    className={qcAnswer == null ? 'opt' : i === quickCheck[qcIndex].correctIndex ? 'opt right' : i === qcAnswer ? 'opt wrong' : 'opt'}
                    disabled={qcAnswer != null}
                    onClick={() => handleQcAnswer(i)}
                  >
                    <span className="k">{String.fromCharCode(65 + i)}</span>
                    {opt}
                  </button>
                ))}
              </div>
              {qcAnswer != null && (
                <button className="np-btn white" onClick={handleQcNext}>
                  {qcIndex + 1 < quickCheck.length ? 'Next question' : 'Done'}
                </button>
              )}
            </section>
          )}

          <section className="np-card np-fade">
            <h2>Finish this chapter</h2>
            <span className="np-small">Rate how well you understood it — card intervals for this chapter adjust accordingly.</span>
            <div className="diff">
              <button type="button" onClick={() => void handleFinishChapter('hard')}>
                Difficult
              </button>
              <button type="button" onClick={() => void handleFinishChapter('good')}>
                Moderate
              </button>
              <button type="button" onClick={() => void handleFinishChapter('easy')}>
                Easy
              </button>
            </div>
            <div className="endrow">
              <button type="button" className="np-btn ghost" onClick={() => void handleMarkRead()}>
                Mark chapter read
              </button>
              <button
                type="button"
                className="np-btn"
                onClick={() => navigate(`/academy/review?chapter=${chapter.id}`)}
                disabled={dueCount === 0 && newCount === 0}
              >
                Review {dueCount} due cards
              </button>
            </div>
          </section>

          <section className="np-card np-fade" dir="rtl">
            <h2>خروجی کل فصل</h2>
            <span className="np-small">
              متن کامل فصل{parts.length > 0 ? ' (همهٔ بخش‌ها)' : ''} و جمع‌بندی بالینی، به‌صورت یک فایل Markdown — برای NotebookLM، Files یا Drive.
            </span>
            <div className="endrow">
              <button type="button" className="np-btn" onClick={() => void handleExportChapter()} disabled={!chapter.note?.trim() && !parts.some((p) => p.note?.trim())}>
                ⬇️ خروجی برای NotebookLM
              </button>
            </div>
          </section>
        </div>

        <aside className="side-r">
          {approvedCards.length > 0 && (
            <section className="np-card np-fade" style={{ gap: 10 }}>
              <h2>Cards from this chapter</h2>
              <div className="fcount">
                <b>{approvedCards.length}</b>
                <span className="np-small">
                  cards · {dueCount} due today
                  <br />
                  Highlight text to add one
                </span>
              </div>
            </section>
          )}
          {(linkedTopics.length > 0 || linkedPatients.length > 0) && (
            <section className="np-card np-fade" style={{ gap: 8 }}>
              <h2>Linked</h2>
              {linkedTopics.map((t) => (
                <Link className="chip2" to={`/academy/${t.id}`} key={t.id} style={{ textDecoration: 'none' }}>
                  <AcademyIcon width={14} height={14} />
                  Academy: {t.name}
                </Link>
              ))}
              {linkedPatients.map((p) => (
                <Link className="chip2" to={`/patients/${p.id}`} key={p.id} style={{ textDecoration: 'none' }}>
                  <PatientsIcon width={14} height={14} />
                  <span className="np-fa">{p.name}</span>
                </Link>
              ))}
            </section>
          )}
          {linkedPatients.length > 0 && (
            <PatientCaseCardForm chapterId={chapter.id} patients={linkedPatients} onCreated={(card) => setCards((prev) => [...prev, card])} />
          )}
        </aside>
      </div>
    </div>
  )
}
