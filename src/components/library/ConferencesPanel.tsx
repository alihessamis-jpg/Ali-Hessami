import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { attachGuidelinePdf, guidelinePdfUrl, type GuidelineWithChapters } from '../../lib/api/guidelines'
import { importConferenceZip, listConferences } from '../../lib/api/conferences'
import { describeError } from '../../lib/describeError'
import { matchesSearch } from '../../lib/textFilter'
import { UploadIcon } from '../icons'

export function ConferencesPanel({ search }: { search: string }) {
  const [items, setItems] = useState<GuidelineWithChapters[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pdfBusy, setPdfBusy] = useState<string | null>(null)
  const zipInput = useRef<HTMLInputElement>(null)
  const pdfInput = useRef<HTMLInputElement>(null)
  const pdfTarget = useRef<string | null>(null)

  function load() {
    return listConferences()
      .then(setItems)
      .catch((err) => setError(describeError(err, 'فهرست کنفرانس‌ها باز نشد')))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    void load()
  }, [])

  async function handleZip(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setImporting(true)
    setError(null)
    setNotice(null)
    try {
      const { title, missingSlides } = await importConferenceZip(file)
      setNotice(missingSlides > 0 ? `«${title}» وارد شد، ولی ${missingSlides} اسلاید عکس نداشت.` : `«${title}» کامل وارد شد.`)
      await load()
    } catch (err) {
      setError(describeError(err, 'فایل اسلاید وارد نشد'))
    } finally {
      setImporting(false)
    }
  }

  async function handlePdf(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    const bookId = pdfTarget.current
    if (!file || !bookId) return
    setPdfBusy(bookId)
    setError(null)
    try {
      const path = await attachGuidelinePdf(bookId, file)
      setItems((prev) => prev.map((g) => (g.book.id === bookId ? { ...g, book: { ...g.book, pdfPath: path } } : g)))
    } catch (err) {
      setError(describeError(err, 'PDF آپلود نشد'))
    } finally {
      setPdfBusy(null)
    }
  }

  async function openPdf(path: string) {
    // Open the tab synchronously (iOS Safari blocks window.open after an await).
    const win = window.open('', '_blank')
    try {
      const url = await guidelinePdfUrl(path)
      if (win) win.location.href = url
      else window.location.href = url
    } catch (err) {
      win?.close()
      setError(describeError(err, 'PDF باز نشد'))
    }
  }

  const visible = items
    .filter(({ book }) => matchesSearch([book.title, book.edition, book.scope, book.summary], search))
    .sort((a, b) => b.book.createdAt.localeCompare(a.book.createdAt))

  return (
    <div className="parts np-fade gl-list np-fa" dir="rtl" style={{ animationDelay: '.16s' }}>
      <div className="gl-bar">
        <span className="np-small" style={{ flex: 1, minWidth: 0 }}>
          اسلایدها و یادداشت‌های ارائه‌های شما؛ جدا از کتاب‌ها و گایدلاین‌ها.
        </span>
        <button type="button" className="np-btn sm" style={{ minHeight: 44 }} onClick={() => zipInput.current?.click()} disabled={importing}>
          <UploadIcon width={16} height={16} />
          {importing ? 'در حال وارد کردن…' : 'افزودن اسلاید (zip)'}
        </button>
        <input ref={zipInput} type="file" accept=".zip" hidden onChange={(e) => void handleZip(e)} />
        <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => void handlePdf(e)} />
      </div>

      {importing && (
        <p className="np-small gl-notice" role="status">
          اسلایدها یکی‌یکی آپلود می‌شوند؛ این صفحه را باز نگه دارید.
        </p>
      )}
      {notice && (
        <p className="np-small gl-notice" role="status">
          {notice}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}

      {loading ? (
        <p className="np-small">در حال باز کردن…</p>
      ) : visible.length === 0 ? (
        <p className="empty-state">{items.length === 0 ? 'هنوز کنفرانسی اضافه نشده است.' : 'کنفرانسی با این عبارت پیدا نشد.'}</p>
      ) : (
        visible.map(({ book, chapters }) => (
          <article className="np-card gl-card" key={book.id}>
            <div className="gl-tags">
              {book.edition && (
                <span className="np-tag" dir="auto" style={{ color: '#1546A8', background: '#E3EDFD' }}>
                  {book.edition}
                </span>
              )}
            </div>
            <h2 className="gl-title" dir="auto">
              {book.title}
            </h2>
            {book.scope && (
              <span className="np-small" dir="auto">
                {book.scope}
              </span>
            )}
            {book.summary && (
              <p className="gl-summary" dir="rtl">
                {book.summary}
              </p>
            )}
            <div className="gl-tiles">
              {chapters.map((c) => (
                <Link key={c.id} className="gl-tile" to={`/academy/reader/${c.id}`}>
                  <span className="gl-tile-ic" aria-hidden="true">
                    📽️
                  </span>
                  <b>{chapters.length === 1 ? 'باز کردن ارائه' : c.title}</b>
                  <span>{c.subtitle ?? 'اسلایدها و یادداشت‌ها'}</span>
                </Link>
              ))}
              {book.sourceChapterId && (
                <Link className="gl-tile" to={`/academy/reader/${book.sourceChapterId}`}>
                  <span className="gl-tile-ic" aria-hidden="true">
                    📖
                  </span>
                  <b>فصل مرتبط</b>
                  <span>رفتن به فصل کتاب</span>
                </Link>
              )}
              {book.pdfPath && (
                <button type="button" className="gl-tile" onClick={() => void openPdf(book.pdfPath as string)}>
                  <span className="gl-tile-ic" aria-hidden="true">
                    📄
                  </span>
                  <b>{book.pdfPath.endsWith('.pptx') ? 'پاورپوینت اسلایدها' : 'PDF اسلایدها'}</b>
                  <span>باز کردن فایل کامل</span>
                </button>
              )}
              <button
                type="button"
                className="gl-tile"
                disabled={pdfBusy === book.id}
                onClick={() => {
                  pdfTarget.current = book.id
                  pdfInput.current?.click()
                }}
              >
                <span className="gl-tile-ic" aria-hidden="true">
                  📎
                </span>
                <b>{pdfBusy === book.id ? 'در حال آپلود…' : book.pdfPath ? 'تعویض PDF' : 'افزودن PDF'}</b>
                <span>فایل ارائه را کنارش نگه دارید</span>
              </button>
            </div>
          </article>
        ))
      )}
    </div>
  )
}
