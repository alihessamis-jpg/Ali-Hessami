import { supabase } from './supabaseClient'

export const IMAGING_BUCKET = 'imaging'
const CHAPTER_FIGURES_BUCKET = 'chapter-figures'

// Supabase's free tier caps total project storage at 1 GiB; used as the
// denominator for the usage indicator until the project is on a paid plan.
export const FREE_TIER_STORAGE_LIMIT_BYTES = 1024 * 1024 * 1024

// Walks every folder under `path` in the bucket (storage.list() is not
// recursive, and folders are just entries with a null id/metadata) and sums
// up the real file sizes it finds.
async function listAllFileSizes(bucket: string, path: string): Promise<number[]> {
  const { data, error } = await supabase.storage.from(bucket).list(path, { limit: 1000 })
  if (error) throw error
  const sizes: number[] = []
  for (const entry of data ?? []) {
    const fullPath = path ? `${path}/${entry.name}` : entry.name
    if (entry.id === null) {
      sizes.push(...(await listAllFileSizes(bucket, fullPath)))
    } else {
      sizes.push(entry.metadata?.size ?? 0)
    }
  }
  return sizes
}

export async function getStorageUsageBytes(userId: string): Promise<number> {
  const sizes = await listAllFileSizes(IMAGING_BUCKET, userId)
  return sizes.reduce((sum, size) => sum + size, 0)
}


// Phone photos of sonography/X-ray screens and kardex pages are often 5–7 MB.
// Before upload, scale them to at most MAX_IMAGE_EDGE px on the long side and
// re-encode as JPEG — still sharp enough to read text and anatomy, usually
// 90%+ smaller. PDFs and anything the browser cannot decode upload unchanged,
// and the original is kept if re-encoding would not make it smaller.
const MAX_IMAGE_EDGE = 2000
const JPEG_QUALITY = 0.85
const COMPRESS_MIN_BYTES = 300 * 1024

export async function compressImageFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif' || file.size < COMPRESS_MIN_BYTES) return file
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height))
    const width = Math.round(bitmap.width * scale)
    const height = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    bitmap.close()
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY))
    if (!blob || blob.size >= file.size) return file
    const base = file.name.replace(/\.[^.]+$/, '') || 'image'
    return new File([blob], `${base}.jpg`, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch {
    return file
  }
}

export async function uploadImagingFile(userId: string, original: File): Promise<string> {
  const file = await compressImageFile(original)
  const ext = file.name.split('.').pop()
  const path = `${userId}/${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(IMAGING_BUCKET).upload(path, file)
  if (error) throw error
  return path
}

export async function getImagingSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(IMAGING_BUCKET)
    .createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

// Reuses the same bucket/RLS policy as imaging (both are userId-prefixed
// object keys), just under a separate path segment.
export async function uploadPatientDocumentFile(userId: string, patientId: string, original: File): Promise<string> {
  const file = await compressImageFile(original)
  const ext = file.name.split('.').pop()
  const path = `${userId}/patient-docs/${patientId}-${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(IMAGING_BUCKET).upload(path, file)
  if (error) throw error
  return path
}

export async function getPatientDocumentSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(IMAGING_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

export async function deletePatientDocumentFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(IMAGING_BUCKET).remove([path])
  if (error) throw error
}

// Same bucket again, under an academy-attachments path segment (PDF
// summaries, podcast-style audio, self-made test files for a study topic).
export async function uploadAcademyAttachmentFile(userId: string, topicId: string, file: File): Promise<string> {
  const ext = file.name.split('.').pop()
  const path = `${userId}/academy-attachments/${topicId}-${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(IMAGING_BUCKET).upload(path, file)
  if (error) throw error
  return path
}

export async function getAcademyAttachmentSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(IMAGING_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

export async function deleteAcademyAttachmentFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(IMAGING_BUCKET).remove([path])
  if (error) throw error
}

// Same bucket again, under a reference-attachments path segment (photos/PDFs
// of dosing tables and other reference material kept alongside the Drug/
// Dialysis reference lists).
export async function uploadReferenceAttachmentFile(userId: string, original: File): Promise<string> {
  const file = await compressImageFile(original)
  const ext = file.name.split('.').pop()
  const path = `${userId}/reference-attachments/${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(IMAGING_BUCKET).upload(path, file)
  if (error) throw error
  return path
}

export async function getReferenceAttachmentSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(IMAGING_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

export async function deleteReferenceAttachmentFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(IMAGING_BUCKET).remove([path])
  if (error) throw error
}

// Same bucket again, under a followup-attachments path segment (pathology
// reports and other result documents attached to a Follow-up item).
export async function uploadFollowUpAttachmentFile(userId: string, followUpId: string, original: File): Promise<string> {
  const file = await compressImageFile(original)
  const ext = file.name.split('.').pop()
  const path = `${userId}/followup-attachments/${followUpId}-${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(IMAGING_BUCKET).upload(path, file)
  if (error) throw error
  return path
}

export async function getFollowUpAttachmentSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(IMAGING_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

export async function deleteFollowUpAttachmentFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(IMAGING_BUCKET).remove([path])
  if (error) throw error
}

// v1.3: book figures (`chapter-figures` bucket, its own private bucket so the
// RLS policy stays scoped to figure images). The path is
// userId/bookId/chNN/figureKey.ext -- the bookId segment matters because two
// books can both have a "chapter 3" whose note uses the figure key
// `ch3-fig1-img`; without it the second book's upload overwrites the first's
// image. Rows written before this segment existed keep their old
// userId/chNN/... path and still resolve, since reads use the stored path.
export async function uploadChapterFigureFile(
  userId: string,
  bookId: string,
  chapterNumber: number,
  figureKey: string,
  file: File
): Promise<string> {
  const ext = file.name.split('.').pop()
  const path = `${userId}/${bookId}/ch${chapterNumber}/${figureKey}${ext ? `.${ext}` : ''}`
  const { error } = await supabase.storage.from(CHAPTER_FIGURES_BUCKET).upload(path, file, { upsert: true })
  if (error) throw error
  return path
}

export async function getChapterFigureSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(CHAPTER_FIGURES_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}

export async function deleteChapterFigureFile(path: string): Promise<void> {
  const { error } = await supabase.storage.from(CHAPTER_FIGURES_BUCKET).remove([path])
  if (error) throw error
}

// Academy → Guidelines: the original guideline PDF, kept beside the
// imported text in the private chapter-figures bucket (same owner-folder
// policy), at userId/guidelines/<bookId>.pdf.
export async function uploadGuidelinePdfFile(userId: string, bookId: string, file: File): Promise<string> {
  // Unique per upload: the service worker caches stored files by path
  // (vite.config.ts), so re-using one path would serve a replaced PDF stale.
  const path = `${userId}/guidelines/${bookId}-${Date.now()}.pdf`
  const { error } = await supabase.storage
    .from(CHAPTER_FIGURES_BUCKET)
    .upload(path, file, { contentType: 'application/pdf' })
  if (error) throw error
  return path
}

// A conference's slide file (.pdf or .pptx) as uploaded, in the same private
// folder; unique per upload for the same caching reason.
export async function uploadSlideFile(userId: string, bookId: string, file: File, ext: 'pdf' | 'pptx'): Promise<string> {
  const path = `${userId}/guidelines/${bookId}-${Date.now()}.${ext}`
  const contentType = ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  const { error } = await supabase.storage.from(CHAPTER_FIGURES_BUCKET).upload(path, file, { contentType })
  if (error) throw error
  return path
}

export async function getGuidelinePdfSignedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from(CHAPTER_FIGURES_BUCKET).createSignedUrl(path, 60 * 60)
  if (error) throw error
  return data.signedUrl
}
