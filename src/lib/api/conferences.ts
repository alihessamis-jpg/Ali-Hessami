// Academy → Conferences.
//
// A conference is a library_books row with kind = 'conference' and one
// ordinary chapter that holds the slides (book figures) and speaker notes, so
// the Reader, its full-screen viewer and offline cache work unchanged.
import JSZip from 'jszip'
import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import { listBooksOfKind, type GuidelineWithChapters } from './guidelines'
import { importNoteBundle, type BundleImportProgress } from '../bundleImport'
import { uploadSlideFile } from '../storage'
import { parseConferenceMeta, slideFileKind, slideTitleFromFileName, type ConferenceMeta } from '../conferenceFile'

export async function listConferences(): Promise<GuidelineWithChapters[]> {
  return listBooksOfKind('conference')
}

async function ensureConference(meta: ConferenceMeta): Promise<string> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  const { data: existing, error } = await supabase.from('library_books').select('id, kind').eq('slug', meta.slug).maybeSingle()
  if (error) throw error
  let bookId = (existing as { id: string } | null)?.id
  if (!bookId) {
    const { data, error: insertError } = await supabase
      .from('library_books')
      .insert({
        owner_id: user.id,
        kind: 'conference',
        slug: meta.slug,
        title: meta.title,
        edition: meta.edition,
        year: meta.year,
        publisher: 'Nephron',
        organization: 'کنفرانس',
        doc_status: 'اسلایدهای ارائهٔ شخصی',
        scope: meta.scope,
        summary: meta.summary,
        editors: [],
      })
      .select('id')
      .single()
    if (insertError) throw insertError
    bookId = (data as { id: string }).id
  }
  const { data: chapter, error: chapterError } = await supabase
    .from('library_chapters')
    .select('id')
    .eq('book_id', bookId)
    .eq('chapter_number', 1)
    .maybeSingle()
  if (chapterError) throw chapterError
  if (!chapter) {
    const { error: insertError } = await supabase.from('library_chapters').insert({
      owner_id: user.id,
      book_id: bookId,
      part_roman: 'A',
      part_title: 'اسلایدها',
      chapter_number: 1,
      title: meta.chapterTitle,
      language: 'fa',
      direction: 'rtl',
    })
    if (insertError) throw insertError
  }
  return bookId
}

/** Imports one slide .zip into its own conference entry; creates the entry on first import. */
export async function importConferenceZip(
  file: File,
  onProgress?: (p: BundleImportProgress) => void
): Promise<{ bookId: string; title: string; missingSlides: number }> {
  const zip = await JSZip.loadAsync(file)
  const notes = Object.values(zip.files).filter((f) => !f.dir && f.name.toLowerCase().endsWith('.md'))
  if (notes.length !== 1) throw new Error('این zip، فایل اسلاید کنفرانس نیست و وارد نشد.')
  const meta = parseConferenceMeta(await notes[0].async('text'))
  const bookId = await ensureConference(meta)
  const report = await importNoteBundle([file], onProgress)
  const result = report.files[0]
  if (!result || result.error) throw new Error(result?.error ?? 'ایمپورت ناموفق بود')
  return { bookId, title: meta.title, missingSlides: result.missingFigures.length }
}

// --- Slides of a book chapter ---------------------------------------------
//
// Slides stay their own conference entry (own upload, own reader page); the
// entry's source_chapter_id is the only thing that ties it to the chapter.

/** Links a conference to a book chapter, or unlinks it with null. Deletes nothing. */
export async function setConferenceChapter(bookId: string, chapterId: string | null): Promise<void> {
  const { error } = await supabase.from('library_books').update({ source_chapter_id: chapterId }).eq('id', bookId).eq('kind', 'conference')
  if (error) throw error
}

/** Adds slides (.zip slide package, .pdf or .pptx) from a chapter's page and links them to that chapter. */
export async function addChapterSlides(
  chapterId: string,
  file: File,
  onProgress?: (p: BundleImportProgress) => void
): Promise<{ title: string; missingSlides: number }> {
  const kind = slideFileKind(file.name, file.size)
  if (kind === 'zip') {
    const { bookId, title, missingSlides } = await importConferenceZip(file, onProgress)
    await setConferenceChapter(bookId, chapterId)
    return { title, missingSlides }
  }
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  // Upload first: a failed upload then leaves no empty entry behind.
  const bookId = crypto.randomUUID()
  const path = await uploadSlideFile(user.id, bookId, file, kind)
  const title = slideTitleFromFileName(file.name)
  const { error } = await supabase.from('library_books').insert({
    id: bookId,
    owner_id: user.id,
    kind: 'conference',
    slug: `conf-file-${bookId}`,
    title,
    publisher: 'Nephron',
    organization: 'کنفرانس',
    doc_status: 'اسلایدهای ارائهٔ شخصی',
    editors: [],
    pdf_path: path,
    source_chapter_id: chapterId,
  })
  if (error) throw error
  return { title, missingSlides: 0 }
}
