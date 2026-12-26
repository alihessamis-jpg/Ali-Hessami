// Academy → Conferences: reads the header of a conference slide file (.md in a
// .zip with its slide images) and decides where it may be imported.
//
// A conference file may only ever go to a conference entry: its `book_id:` has
// to start with "conf-", so importing slides can never replace the note of a
// textbook or guideline chapter.
export interface ConferenceMeta {
  slug: string
  title: string
  edition: string | null
  year: number | null
  scope: string | null
  summary: string | null
  chapterTitle: string
}

export type SlideFileKind = 'zip' | 'pdf' | 'pptx'

/** Storage rejects single files above 50 MB on the current plan. */
export const MAX_SLIDE_FILE_MB = 50

/** What a picked slide file is, by its name; throws a user-facing message for anything else. */
export function slideFileKind(name: string, sizeBytes: number): SlideFileKind {
  const ext = name.toLowerCase().split('.').pop()
  if (ext !== 'zip' && ext !== 'pdf' && ext !== 'pptx') throw new Error('فقط فایل PDF، پاورپوینت (pptx) یا zip اسلاید قابل افزودن است.')
  if (ext !== 'zip' && sizeBytes > MAX_SLIDE_FILE_MB * 1024 * 1024) {
    throw new Error(`حجم فایل بیشتر از ${MAX_SLIDE_FILE_MB} مگابایت است؛ نسخهٔ کم‌حجم‌تر را انتخاب کنید.`)
  }
  return ext
}

/** Title for slides uploaded as a bare file: the file name without extension or underscores. */
export function slideTitleFromFileName(name: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ').trim() || 'اسلایدها'
}

const FRONT_MATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---/

export function parseConferenceMeta(raw: string): ConferenceMeta {
  const match = raw.match(FRONT_MATTER_RE)
  const fields: Record<string, string> = {}
  for (const line of (match?.[1] ?? '').split('\n')) {
    const m = line.match(/^([A-Za-z_]+):\s*(.*)$/)
    if (m) fields[m[1]] = m[2].trim()
  }
  const slug = fields.book_id ?? ''
  if (!/^conf-[a-z0-9-]+$/.test(slug)) {
    throw new Error('این فایل، فایل اسلاید کنفرانس نیست و وارد نشد.')
  }
  if (Number(fields.chapter) !== 1 || fields.chapter_part) {
    throw new Error('ساختار این فایل کنفرانس درست نیست و وارد نشد.')
  }
  const year = Number(fields.conference_year)
  return {
    slug,
    title: fields.conference_title || slug,
    edition: fields.conference_date || null,
    year: Number.isInteger(year) && year > 1900 ? year : null,
    scope: fields.conference_scope || null,
    summary: fields.conference_summary || null,
    chapterTitle: fields.conference_short_title || fields.conference_title || slug,
  }
}
