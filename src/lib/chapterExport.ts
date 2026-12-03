// "Export for NotebookLM": turns a Library chapter (its own note, or every
// part's note, plus the clinical summary) into one clean Markdown file.
// Nephron's chapter-note syntax (NEPHRON_CHAPTER_FORMAT.md) is rewritten
// into plain Markdown that any reader -- NotebookLM, Files, Drive -- shows
// correctly: attribute blocks dropped, page chips and callouts spelled out,
// figures turned into a caption line. Text itself is never changed, so the
// Persian prose and the English medical terms come out exactly as stored.
import type { LibraryChapter, LibraryChapterPart } from '../types/domain'

const CALLOUT_LABELS: Record<string, string> = {
  pearl: '💎 Pearl:',
  flag: '🚩 Red flag:',
  outside: 'خارج از کتاب:',
  discrepancy: '⚠️ Discrepancy:',
  explain: 'توضیح ساده:',
  answer: '✅ پاسخ:',
  fa: '',
}

const FIGURE_LINE_RE = /^!\[([^\]]*)\]\(figures\/[^)]+\)\{#[\w-]+\s+\.figure\}\s*$/
const TRANSLATION_HEADING_RE = /^#{3,4}\s+ترجمه\s*(\{[^}]*\})?\s*$/

/** Rewrites one chapter note from Nephron's syntax into plain Markdown. */
export function cleanNoteForExport(note: string): string {
  const out: string[] = []
  for (const raw of note.replace(/\r\n?/g, '\n').split('\n')) {
    let line = raw
    // "### ترجمه" only marks where the Persian text starts; the reader hides it.
    if (TRANSLATION_HEADING_RE.test(line.trim())) continue

    const fig = line.trim().match(FIGURE_LINE_RE)
    if (fig) {
      out.push(`*[Figure: ${fig[1].trim() || 'untitled'}]*`)
      continue
    }

    // > [!pearl] text  ->  > **💎 Pearl:** text
    line = line.replace(/^(\s*>\s*)\[!(\w+)\]\s*/, (_m, lead: string, kind: string) => {
      const label = CALLOUT_LABELS[kind.toLowerCase()]
      if (label === undefined) return lead
      return label ? `${lead}**${label}** ` : lead
    })
    // {p.1756} / {p. 1756-1757}  ->  (p. 1756)
    line = line.replace(/\{p\.\s*([\d–\-, ]+)\}/g, (_m, pages: string) => `(p. ${pages.trim()})`)
    // trailing / inline attribute blocks: {#id}, {#id .mcq}, {.explain}
    line = line.replace(/\s*\{(?:#[\w-]+|\.[\w-]+)(?:\s+[#.][\w-]+)*\}/g, '')
    // empty HTML anchors (<a id="x"></a>) used only as jump targets
    line = line.replace(/<a\s+(?:id|name)="[^"]*"\s*><\/a>/g, '')
    // [[#anchor|text]] in-chapter links -> just the text
    line = line.replace(/\[\[#[\w-]+\|([^\]]+)\]\]/g, '$1')
    out.push(line)
  }
  return out
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

const SKIP_KEYS = new Set(['ref', 'tone', 'tag', 'id', 'anchor'])

function inline(text: string): string {
  return text.replace(/\[\[#[\w-]+\|([^\]]+)\]\]/g, '$1').trim()
}

/** Flattens the clinical-summary JSON into nested Markdown bullets. */
export function clinicalSummaryToMarkdown(summary: unknown): string {
  const lines: string[] = []
  function walk(value: unknown, depth: number) {
    const pad = '  '.repeat(Math.max(0, depth))
    if (value == null) return
    if (typeof value === 'string') {
      if (value.trim()) lines.push(`${pad}- ${inline(value)}`)
      return
    }
    if (typeof value === 'number' || typeof value === 'boolean') return
    if (Array.isArray(value)) {
      for (const v of value) walk(v, depth)
      return
    }
    if (typeof value === 'object') {
      const obj = value as Record<string, unknown>
      // A red-flag item keeps its meaning in plain text.
      const prefix = obj.tag === 'red' ? '🚩 ' : obj.tag === 'key' ? '⭐ ' : ''
      let headed = false
      for (const [key, v] of Object.entries(obj)) {
        if (SKIP_KEYS.has(key)) continue
        if (typeof v === 'string') {
          if (!v.trim()) continue
          lines.push(`${'  '.repeat(Math.max(0, depth + (headed ? 1 : 0)))}- ${headed ? '' : prefix}${inline(v)}`)
          headed = true
        } else {
          walk(v, depth + (headed ? 1 : 0))
        }
      }
    }
  }
  walk(summary, 0)
  return lines.join('\n')
}

export interface ChapterExportInput {
  chapter: Pick<LibraryChapter, 'chapterNumber' | 'title' | 'startPage' | 'endPage' | 'partRoman' | 'partTitle' | 'note' | 'clinicalSummary'>
  parts: Pick<LibraryChapterPart, 'partNumber' | 'title' | 'subtitle' | 'note'>[]
  bookTitle: string | null
}

export function buildChapterExport({ chapter, parts, bookTitle }: ChapterExportInput): string {
  const head: string[] = []
  if (bookTitle) head.push(`# ${bookTitle}`)
  head.push(`## Chapter ${chapter.chapterNumber}: ${chapter.title}`)
  const meta: string[] = []
  if (chapter.partTitle) meta.push(`Part ${chapter.partRoman ?? ''} · ${chapter.partTitle}`.replace(/\s+·/, ' ·'))
  if (chapter.startPage != null && chapter.endPage != null) meta.push(`pp. ${chapter.startPage}–${chapter.endPage}`)
  if (meta.length) head.push(`*${meta.join(' · ')}*`)

  const body: string[] = []
  const sorted = [...parts].sort((a, b) => a.partNumber - b.partNumber)
  if (sorted.length > 0) {
    if (chapter.note?.trim()) body.push(cleanNoteForExport(chapter.note))
    for (const p of sorted) {
      if (!p.note?.trim()) continue
      const title = [`بخش ${p.partNumber}`, p.title].filter(Boolean).join(': ')
      body.push(`# ${title}${p.subtitle ? `\n*${p.subtitle}*` : ''}\n\n${cleanNoteForExport(p.note)}`)
    }
  } else if (chapter.note?.trim()) {
    body.push(cleanNoteForExport(chapter.note))
  }

  if (chapter.clinicalSummary) {
    const cs = clinicalSummaryToMarkdown(chapter.clinicalSummary)
    if (cs) body.push(`# جمع‌بندی بالینی (Clinical summary)\n\n${cs}`)
  }

  return `${head.join('\n\n')}\n\n---\n\n${body.join('\n\n---\n\n')}\n`
}

/** File name with only letters, digits, spaces and . _ - (safe on iPad Files). */
export function chapterExportFileName(bookTitle: string | null, chapterNumber: number, title: string): string {
  const clean = (s: string) =>
    s
      .replace(/[^\p{L}\p{N} ._-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  const book = bookTitle ? clean(bookTitle.split(' · ')[0]).slice(0, 50) : 'Nephron'
  const ch = String(chapterNumber).padStart(2, '0')
  return `${book} - Ch${ch} - ${clean(title).slice(0, 70)}.md`
}

/**
 * Hands the file to the iPad/iPhone share sheet (Save to Files, Drive,
 * NotebookLM app…) when the browser can share files; otherwise downloads it.
 * Must be called straight from the click handler so the share keeps the
 * user gesture.
 */
export async function shareOrDownloadText(fileName: string, text: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' })
  const file = new File([blob], fileName, { type: 'text/markdown' })
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean }
  if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: fileName })
      return 'shared'
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled'
      // fall through to a plain download
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return 'downloaded'
}
