import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { guidelinePdfUrl, type GuidelineWithChapters } from '../../lib/api/guidelines'
import { addChapterSlides, listConferences, setConferenceChapter } from '../../lib/api/conferences'
import { describeError } from '../../lib/describeError'

/** "Slides of this chapter" on a book chapter's Reader page. */
export function ChapterSlidesPanel({ chapterId }: { chapterId: string }) {
  const [all, setAll] = useState<GuidelineWithChapters[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let cancelled = false
    listConferences()
      .then((rows) => {
        if (!cancelled) setAll(rows)
      })
      .catch(() => {
        // Offline or a failed request: the chapter itself still reads fine.
        if (!cancelled) setAll(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const linked = (all ?? []).filter((c) => c.book.sourceChapterId === chapterId)
  const others = (all ?? []).filter((c) => !c.book.sourceChapterId)

  async function run(label: string, task: () => Promise<string>) {
    setBusy(label)
    setError(null)
    setNotice(null)
    try {
      const message = await task()
      setAll(await listConferences())
      setNotice(message)
    } catch (err) {
      setError(describeError(err, 'انجام نشد؛ دوباره امتحان کنید'))
    } finally {
      setBusy(null)
    }
  }

  function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    void run('در حال آپلود اسلایدها… صفحه را باز نگه دارید', async () => {
      const { title, missingSlides } = await addChapterSlides(chapterId, file)
      return missingSlides > 0 ? `«${title}» اضافه شد، ولی ${missingSlides} اسلاید عکس نداشت.` : `«${title}» به این فصل اضافه شد.`
    })
  }

  async function openFile(path: string) {
    // Open the tab synchronously (iOS Safari blocks window.open after an await).
    const win = window.open('', '_blank')
    try {
      const url = await guidelinePdfUrl(path)
      if (win) win.location.href = url
      else window.location.href = url
    } catch (err) {
      win?.close()
      setError(describeError(err, 'فایل اسلاید باز نشد'))
    }
  }

  return (
    <section className="np-card np-fa" dir="rtl" style={{ gap: 12 }} aria-label="اسلایدهای این فصل">
      <div className="gl-bar">
        <b style={{ flex: 1, minWidth: 0 }}>📽️ اسلایدهای این فصل</b>
        <button type="button" className="np-btn sm" style={{ minHeight: 44 }} disabled={busy !== null} onClick={() => fileInput.current?.click()}>
          افزودن اسلاید
        </button>
        {(linked.length > 0 || others.length > 0) && (
          <button type="button" className="np-btn ghost sm" style={{ minHeight: 44 }} aria-expanded={managing} onClick={() => setManaging((v) => !v)}>
            {managing ? 'بستن' : 'تنظیم'}
          </button>
        )}
        <input
          ref={fileInput}
          type="file"
          accept=".zip,.pdf,.pptx,application/zip,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation"
          hidden
          onChange={handleFile}
        />
      </div>

      {busy && (
        <p className="np-small gl-notice" role="status">
          {busy}
        </p>
      )}
      {notice && (
        <p className="np-small gl-notice" role="status">
          {notice}
        </p>
      )}
      {error && <p className="form-error">{error}</p>}

      {linked.length > 0 ? (
        <div className="gl-tiles">
          {linked.flatMap(({ book, chapters }) => [
            ...chapters.map((c) => (
              <Link key={c.id} className="gl-tile" to={`/academy/reader/${c.id}`}>
                <b dir="auto">{book.title}</b>
                <span>{c.subtitle ?? 'اسلایدها و یادداشت‌ها'}</span>
              </Link>
            )),
            ...(book.pdfPath
              ? [
                  <button key={`${book.id}-file`} type="button" className="gl-tile" onClick={() => void openFile(book.pdfPath as string)}>
                    <b dir="auto">{book.title}</b>
                    <span>{book.pdfPath.endsWith('.pptx') ? 'باز کردن فایل پاورپوینت' : 'باز کردن فایل PDF'}</span>
                  </button>,
                ]
              : []),
          ])}
        </div>
      ) : (
        <span className="np-small">هنوز اسلایدی برای این فصل نیست. فایل PDF، پاورپوینت یا zip را جدا آپلود کنید؛ متن فصل تغییر نمی‌کند.</span>
      )}

      {managing && (
        <div style={{ display: 'grid', gap: 8 }}>
          {linked.map(({ book }) => (
            <div key={book.id} className="gl-bar">
              <span className="np-small" dir="auto" style={{ flex: 1, minWidth: 0, textAlign: 'right' }}>
                {book.title}
              </span>
              <button
                type="button"
                className="np-btn ghost sm"
                style={{ minHeight: 44 }}
                disabled={busy !== null}
                onClick={() =>
                  void run('در حال ذخیره…', async () => {
                    await setConferenceChapter(book.id, null)
                    return `«${book.title}» از این فصل جدا شد و در Conferences باقی است.`
                  })
                }
              >
                جدا کردن از فصل
              </button>
            </div>
          ))}
          {others.map(({ book }) => (
            <div key={book.id} className="gl-bar">
              <span className="np-small" dir="auto" style={{ flex: 1, minWidth: 0, textAlign: 'right' }}>
                {book.title}
              </span>
              <button
                type="button"
                className="np-btn ghost sm"
                style={{ minHeight: 44 }}
                disabled={busy !== null}
                onClick={() =>
                  void run('در حال ذخیره…', async () => {
                    await setConferenceChapter(book.id, chapterId)
                    return `«${book.title}» به این فصل وصل شد.`
                  })
                }
              >
                وصل کردن به این فصل
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
