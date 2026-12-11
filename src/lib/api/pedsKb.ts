// «پایگاه دانش اطفال» — all Supabase reads/writes for the Pediatric Knowledge
// Base section and its patient-page cards.
//
// The 12 tools run here through the SAME shared module the peds-kb-mcp server
// and the assistant use (supabase/functions/_shared/peds-kb/tools.ts), with
// the browser's signed-in client: RLS keeps every query in the user's rows.
import { supabase } from '../supabaseClient'
import { getAuthUser } from './authUser'
import { uploadGuidelinePdfFile } from '../storage'
import { runKbTool } from '../../../supabase/functions/_shared/peds-kb/tools.ts'
import { LOCAL_ROUTES } from '../../../supabase/functions/_shared/peds-kb/data.ts'
import { C, growthRef, lmsAt, pagesToNote, type GrowthMeas, type KbHit, type KbKind, type LmsRow } from '../pedsKb'

async function ownerId(): Promise<string> {
  const {
    data: { user },
  } = await getAuthUser()
  if (!user) throw new Error('Not authenticated')
  return user.id
}

/** Run one of the 12 peds-KB tools (identical output to the MCP server). */
export async function runKb<T = unknown>(name: string, args: Record<string, unknown>): Promise<T> {
  return (await runKbTool(name, args, { sb: supabase, owner: await ownerId() })) as T
}

// ------------------------------------------------------------------ IDL formulary
export type Availability = 'listed' | 'available' | 'shortage' | 'unavailable'
export interface IdlProduct {
  id: string
  genericName: string
  genericNameFa: string | null
  brandNames: string | null
  dosageForm: string
  strengthValue: number | null
  strengthUnit: string | null
  strengthText: string | null
  perVolumeMl: number | null
  route: string | null
  scored: boolean | null
  availability: Availability
  accessLevel: string | null
  accessNote: string | null
  essential: boolean | null
  vital: boolean | null
  ircCode: string | null
  manufacturer: string | null
  atc: string | null
}
interface IdlRow {
  id: string
  generic_name: string
  generic_name_fa: string | null
  brand_names: string | null
  dosage_form: string
  strength_value: number | null
  strength_unit: string | null
  strength_text: string | null
  per_volume_ml: number | null
  route: string | null
  scored: boolean | null
  availability: Availability
  access_level: string | null
  access_note: string | null
  essential: boolean | null
  vital: boolean | null
  irc_code: string | null
  manufacturer: string | null
  atc: string | null
}
const IDL_COLS =
  'id,generic_name,generic_name_fa,brand_names,dosage_form,strength_value,strength_unit,strength_text,per_volume_ml,route,scored,availability,access_level,access_note,essential,vital,irc_code,manufacturer,atc'
const idl = (r: IdlRow): IdlProduct => ({
  id: r.id,
  genericName: r.generic_name,
  genericNameFa: r.generic_name_fa,
  brandNames: r.brand_names,
  dosageForm: r.dosage_form,
  strengthValue: r.strength_value == null ? null : Number(r.strength_value),
  strengthUnit: r.strength_unit,
  strengthText: r.strength_text,
  perVolumeMl: r.per_volume_ml == null ? null : Number(r.per_volume_ml),
  route: r.route,
  scored: r.scored,
  availability: r.availability,
  accessLevel: r.access_level,
  accessNote: r.access_note,
  essential: r.essential,
  vital: r.vital,
  ircCode: r.irc_code,
  manufacturer: r.manufacturer,
  atc: r.atc,
})

/** IDL products whose generic name starts with `drug` (same match as the dose tool), or contain it when `contains`. */
export async function listIdlProducts(drug: string, contains = false): Promise<IdlProduct[]> {
  const q = drug.trim().replace(/[%_,()]/g, ' ').trim()
  if (!q) return []
  const { data, error } = await supabase
    .from('kb_formulary')
    .select(IDL_COLS)
    .ilike('generic_name', contains ? `%${q}%` : `${q}%`)
    .order('generic_name')
    .order('dosage_form')
    .limit(80)
  if (error) throw error
  return ((data ?? []) as IdlRow[]).map(idl)
}

/** Liquid products with no volume: the dose tool skips them until per_volume_ml is filled (same rules as the tool). */
export async function listIdlMissingVolume(): Promise<IdlProduct[]> {
  const { data, error } = await supabase
    .from('kb_formulary')
    .select(IDL_COLS)
    .is('per_volume_ml', null)
    .not('strength_value', 'is', null)
    .or('dosage_form.ilike.%SUSP%,dosage_form.ilike.%SYRUP%,dosage_form.ilike.%DROP%,dosage_form.ilike.%SOLUTION%,dosage_form.ilike.%ELIXIR%,dosage_form.ilike.%LIQUID%,dosage_form.ilike.%EMULSION%')
    .neq('availability', 'unavailable')
    .order('generic_name')
    .limit(1000)
  if (error) throw error
  return ((data ?? []) as IdlRow[]).map(idl).filter((p) => C.isLiquidForm(p.dosageForm) && !(p.route && LOCAL_ROUTES.test(p.route)))
}

export async function updateIdlProduct(id: string, patch: { availability?: Availability; perVolumeMl?: number | null }): Promise<IdlProduct> {
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.availability) row.availability = patch.availability
  if (patch.perVolumeMl !== undefined) row.per_volume_ml = patch.perVolumeMl
  const { data, error } = await supabase.from('kb_formulary').update(row).eq('id', id).select(IDL_COLS).single()
  if (error) throw error
  return idl(data as IdlRow)
}

// ------------------------------------------------------------------ protocol search
interface KbRow {
  chunk_id: string
  book_title: string
  kind: KbKind
  authority: number
  organization: string | null
  chapter_title: string | null
  heading: string | null
  page_from: number | null
  page_to: number | null
  snippet: string | null
  content: string
}
export async function searchKnowledgeBase(q: string, kinds: KbKind[] | null = null, k = 25): Promise<KbHit[]> {
  const { data, error } = await supabase.rpc('search_kb', { q, p_owner: await ownerId(), p_kinds: kinds?.length ? kinds : null, k })
  if (error) throw error
  return ((data ?? []) as KbRow[]).map((r) => ({
    chunkId: r.chunk_id,
    bookTitle: r.book_title,
    kind: r.kind,
    authority: r.authority,
    organization: r.organization,
    chapterTitle: r.chapter_title,
    heading: r.heading,
    pageFrom: r.page_from,
    pageTo: r.page_to,
    snippet: String(r.snippet ?? '').replace(/<\/?span[^>]*>/g, '**'),
    content: r.content,
  }))
}

// ------------------------------------------------------------------ growth (WHO LMS) for a chart
/**
 * Fetch the LMS rows needed for a set of ages in one request per
 * (reference, measurement), then interpolate locally — instead of two queries
 * per measurement per growth row.
 */
export async function loadLmsTables(sex: 'M' | 'F', ages: number[], measurements: GrowthMeas[]) {
  const tables = new Map<string, LmsRow[]>()
  if (!ages.length) return tables
  const jobs: Promise<void>[] = []
  for (const ref of ['WHO2006', 'WHO2007'] as const) {
    const inRef = ages.filter((a) => growthRef(a) === ref)
    if (!inRef.length) continue
    const lo = Math.max(0, Math.min(...inRef) - 0.1)
    const hi = Math.max(...inRef) + 0.1
    for (const meas of measurements) {
      jobs.push(
        (async () => {
          const { data, error } = await supabase
            .from('kb_growth_lms')
            .select('age_years,l,m,s')
            .eq('reference', ref)
            .eq('measurement', meas)
            .eq('sex', sex)
            .gte('age_years', lo)
            .lte('age_years', hi)
            .order('age_years')
            .limit(2000)
          if (error) throw error
          tables.set(`${ref}|${meas}`, ((data ?? []) as LmsRow[]).map((r) => ({ age_years: +r.age_years, l: +r.l, m: +r.m, s: +r.s })))
        })(),
      )
    }
  }
  await Promise.all(jobs)
  return tables
}
export function lmsFrom(tables: Map<string, LmsRow[]>, meas: GrowthMeas, age: number) {
  const ref = growthRef(age)
  return lmsAt(tables.get(`${ref}|${meas}`) ?? [], ref, meas, age)
}

// ------------------------------------------------------------------ admin tables
export type AdminTable = 'kb_lab_ranges' | 'kb_order_sets' | 'kb_milestones'
const ORDER: Record<AdminTable, string> = { kb_lab_ranges: 'analyte', kb_order_sets: 'title', kb_milestones: 'age_months' }

export async function listAdminRows(table: AdminTable): Promise<Record<string, unknown>[]> {
  const { data, error } = await supabase.from(table).select('*').order(ORDER[table]).limit(2000)
  if (error) throw error
  return (data ?? []) as Record<string, unknown>[]
}
export async function saveAdminRow(table: AdminTable, row: Record<string, unknown>): Promise<Record<string, unknown>> {
  const owner = await ownerId()
  const { id, ...rest } = row
  const payload = { ...rest, owner_id: owner, ...(table === 'kb_order_sets' ? { updated_at: new Date().toISOString() } : {}) }
  const q = id ? supabase.from(table).update(payload).eq('id', id as string) : supabase.from(table).insert(payload)
  const { data, error } = await q.select('*').single()
  if (error) throw error
  return data as Record<string, unknown>
}
export async function deleteAdminRow(table: AdminTable, id: string): Promise<void> {
  const { error } = await supabase.from(table).delete().eq('id', id)
  if (error) throw error
}
export async function bulkInsertAdminRows(table: AdminTable, rows: Record<string, unknown>[]): Promise<number> {
  if (!rows.length) return 0
  const owner = await ownerId()
  let n = 0
  for (let i = 0; i < rows.length; i += 200) {
    const part = rows.slice(i, i + 200).map((r) => ({ ...r, owner_id: owner }))
    const { error } = await supabase.from(table).insert(part)
    if (error) throw new Error(`ردیف ${i + 1}–${i + part.length}: ${error.message}`)
    n += part.length
  }
  return n
}

// ------------------------------------------------------------------ protocol PDF upload
export type ProtocolKind = 'center_protocol' | 'domestic_protocol'
export interface ProtocolBook {
  id: string
  title: string
  kind: KbKind
  organization: string | null
  year: number | null
  totalPages: number | null
  pdfPath: string | null
  createdAt: string
}
export async function listProtocolBooks(): Promise<ProtocolBook[]> {
  const { data, error } = await supabase
    .from('library_books')
    .select('id,title,kind,organization,year,total_pages,pdf_path,created_at')
    .in('kind', ['center_protocol', 'domestic_protocol', 'pharmacopoeia'])
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []).map((b) => ({
    id: b.id,
    title: b.title,
    kind: b.kind,
    organization: b.organization,
    year: b.year,
    totalPages: b.total_pages,
    pdfPath: b.pdf_path,
    createdAt: b.created_at,
  }))
}

/** PDF → text per page (pdf.js, loaded only when needed). */
export async function extractPdfPages(file: File, onPage?: (done: number, total: number) => void): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist')
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url')
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  const pages: string[] = []
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i)
    const tc = await page.getTextContent()
    let line = ''
    const lines: string[] = []
    for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
      if (typeof it.str !== 'string') continue
      line += it.str
      if (it.hasEOL) {
        lines.push(line)
        line = ''
      } else line += ' '
    }
    if (line.trim()) lines.push(line)
    // blank line between paragraphs-ish blocks so chunk_note can split long pages
    pages.push(lines.map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n(?=[^\n]{0,3}\n)/g, '\n\n'))
    onPage?.(i, doc.numPages)
  }
  await doc.destroy()
  return pages
}

/**
 * Store a protocol PDF as a library_books row (kind center_protocol /
 * domestic_protocol) with one chapter holding the page-marked text. The
 * existing note → library_chunks trigger chunks it like every other book, so
 * search_kb / kb_search find it right away, ranked by authority.
 */
export async function uploadProtocol(
  file: File,
  meta: { title: string; kind: ProtocolKind; organization?: string; year?: number | null },
  onProgress?: (msg: string) => void,
): Promise<{ bookId: string; pages: number; textPages: number }> {
  const owner = await ownerId()
  onProgress?.('خواندن متن PDF…')
  const pages = await extractPdfPages(file, (d, t) => onProgress?.(`خواندن صفحه ${d} از ${t}…`))
  const textPages = pages.filter((p) => p.trim().length > 20).length
  if (!textPages) throw new Error('این PDF متن قابل‌انتخاب ندارد (احتمالاً اسکن است). ابتدا آن را OCR کنید.')
  const note = pagesToNote(pages)
  onProgress?.('ساخت منبع…')
  const { data: book, error } = await supabase
    .from('library_books')
    .insert({
      owner_id: owner,
      title: meta.title.trim(),
      kind: meta.kind,
      organization: meta.organization?.trim() || null,
      year: meta.year ?? null,
      total_pages: pages.length,
      editors: [],
    })
    .select('id')
    .single()
  if (error) throw error
  onProgress?.('ذخیره و تقسیم متن به بخش‌ها…')
  const { error: chErr } = await supabase.from('library_chapters').insert({
    owner_id: owner,
    book_id: book.id,
    chapter_number: 1,
    title: meta.title.trim(),
    part_roman: '',
    part_title: '',
    start_page: 1,
    end_page: pages.length,
    pages: pages.length,
    status: 'unread',
    reading_pct: 0,
    note,
    language: /[؀-ۿ]/.test(note.slice(0, 4000)) ? 'fa' : 'en',
    direction: /[؀-ۿ]/.test(note.slice(0, 4000)) ? 'rtl' : 'ltr',
    imported_at: new Date().toISOString(),
  })
  if (chErr) {
    await supabase.from('library_books').delete().eq('id', book.id)
    throw chErr
  }
  onProgress?.('بارگذاری فایل PDF…')
  try {
    const path = await uploadGuidelinePdfFile(owner, book.id, file)
    await supabase.from('library_books').update({ pdf_path: path }).eq('id', book.id)
  } catch {
    // the text is already indexed; the original PDF is a convenience
  }
  return { bookId: book.id, pages: pages.length, textPages }
}

export async function deleteProtocolBook(id: string): Promise<void> {
  // chapters and chunks go with it (ON DELETE CASCADE)
  const { error } = await supabase.from('library_books').delete().eq('id', id)
  if (error) throw error
}
