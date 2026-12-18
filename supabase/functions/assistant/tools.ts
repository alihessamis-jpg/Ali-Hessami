// Nephron AI Multi-Engine — tool implementations, the citation source
// registry and the patient-case summary. Moved verbatim from index.ts so they
// can be unit-tested; behaviour is unchanged. Every tool goes through the
// SECURITY INVOKER SQL functions from assistant_phase1_retrieval_migration.sql
// with the signed-in user's JWT, so RLS keeps it inside the user's library.

export const NOT_FOUND = 'در منابع کتابخانه پیدا نشد'

/** The part of the Supabase client the tools use. */
export interface RpcDb {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{ data: any; error: any }>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (s: unknown): s is string => typeof s === 'string' && UUID_RE.test(s)

/** One citable passage. Stored on ai_messages.sources keyed by id ("S3"). */
export interface Source {
  id: string
  key: string
  kind: 'lib' | 'card' | 'q' | 'drug'
  label: string
  heading: string
  chapterId: string | null
  anchor: string | null
  text: string
}

export class Registry {
  map = new Map<string, Source>()
  n = 0
  constructor(prior: Record<string, Source>) {
    for (const s of Object.values(prior)) {
      this.map.set(s.id, s)
      this.n = Math.max(this.n, Number(s.id.slice(1)) || 0)
    }
  }
  add(s: Omit<Source, 'id'>): string {
    for (const v of this.map.values()) if (v.key === s.key) return v.id
    const id = `S${++this.n}`
    this.map.set(id, { ...s, id })
    return id
  }
}
function cleanTerms(t: unknown): string[] {
  const arr = Array.isArray(t) ? t : [t]
  return arr
    .map((x) => String(x ?? '').trim().slice(0, 60))
    .filter((x) => x.length >= 2)
    .slice(0, 5)
}

const stripHeading = (h: string | null | undefined) =>
  String(h ?? '').replace(/\{#[^}]*\}/g, '').replace(/^#+\s*/, '').trim()

function pageLabel(from: number | null, to: number | null) {
  if (from == null && to == null) return ''
  // \u2066…\u2069 isolates the range so it doesn't flip inside Persian text
  if (from != null && to != null && to !== from) return ` · ص \u2066${from}–${to}\u2069`
  return ` · ص ${from ?? to}`
}

function chapterLabel(r: { book_title?: string | null; chapter_number?: number | null; part_number?: number | null; page_from?: number | null; page_to?: number | null }) {
  return `${r.book_title ?? 'کتاب'} · فصل ${r.chapter_number ?? '?'}${r.part_number != null ? ` · پارت ${r.part_number}` : ''}${pageLabel(r.page_from ?? null, r.page_to ?? null)}`
}
// ---- row shapes returned by the SECURITY INVOKER SQL functions
type Scalar = string | number | null | undefined

/** patient_context(): de-identified case JSON (all keys optional, nulls stripped). */
export interface PatientContext {
  age_years?: number
  sex?: string
  weight_kg?: number
  height_cm?: number
  diagnosis?: string
  underlying_disease?: string
  baseline_cr?: number
  baseline_egfr?: number
  dialysis_status?: string
  dialysis_modality?: string
  transplant_status?: string
  days_since_admission?: number
  history?: Record<string, Scalar>
  vitals?: Record<string, Scalar>
  exam?: Record<string, Scalar>
  labs?: { days_ago?: number; test: string; value?: Scalar; unit?: string; comment?: string }[]
  medications?: {
    name: string
    dose?: Scalar
    dose_per_kg?: Scalar
    route?: string
    freq?: string
    indication?: string
    renal_adj?: string
    active?: boolean
  }[]
  growth?: { days_ago?: number; height_cm?: number; weight_kg?: number; bp?: string }[]
  progress_notes?: { S?: string; O?: string; A?: string; P?: string }[]
}

/** search_library() / get_section() rows. */
interface LibraryRow {
  chunk_id: string
  book_title: string | null
  chapter_id: string
  chapter_number: number | null
  chapter_title: string
  part_number: number | null
  section_idx: number
  heading: string
  anchor: string | null
  page_from: number | null
  page_to: number | null
  content: string
}
interface CardRow {
  card_id: string
  chapter_id: string | null
  chapter_title: string | null
  front: string
  back: string | null
  section_number: string | null
}
interface QuestionRow {
  question_id: string
  chapter_id: string | null
  chapter_title: string | null
  topic: string | null
  question: string
  options: unknown
  correct_index: number | null
  explanation: string | null
}
interface OutlineRow {
  part_number: number | null
  section_idx: number
  heading: string
  chars: number
}
/** drug_reference row (Harriet Lane columns + the clinician's own legacy columns). */
interface DrugRow {
  id: string
  medication: string
  trade_names?: string | null
  drug_class?: string | null
  indication?: string | null
  source?: string | null
  source_key?: string | null
  source_chapter?: string | null
  source_pages?: string | null
  pregnancy_category?: string | null
  breastfeeding_category?: string | null
  renal_caution?: boolean | null
  hepatic_caution?: boolean | null
  pharmacogenomic?: boolean | null
  see_also?: string | null
  monograph?: string | null
  neonatal_dose?: string | null
  interactions?: string | null
  renal_notes?: string | null
  adjusted_dose?: string | null
  notes?: string | null
  [column: string]: unknown
}
interface FormularyRow {
  id: string
  medication: string
  source: string | null
  source_chapter: string | null
  source_pages: string | null
  drug_class: string | null
  excerpt: string | null
  matched_all: boolean
}

// ------------------------------------------------------------------ tool execution
// patient_context JSON -> readable case summary (same layout as the prototype)
export function caseFromContext(c: PatientContext | null): string {
  if (!c) return ''
  const L: string[] = []
  const add = (k: string, v: unknown) => {
    if (v !== null && v !== undefined && String(v).trim() !== '') L.push(`${k}: ${v}`)
  }
  add('سن (سال)', c.age_years)
  add('جنس', c.sex)
  add('وزن (kg)', c.weight_kg)
  add('قد (cm)', c.height_cm)
  add('تشخیص', c.diagnosis)
  add('بیماری زمینه‌ای', c.underlying_disease)
  add('Baseline Cr', c.baseline_cr)
  add('Baseline eGFR', c.baseline_egfr)
  add('دیالیز', [c.dialysis_status, c.dialysis_modality].filter(Boolean).join(' / '))
  add('پیوند', c.transplant_status)
  add('روز بستری', c.days_since_admission)
  const h = c.history ?? {}
  add('CC', h.chief_complaint)
  add('HPI', h.hpi)
  add('نکات کلیدی', h.key_points)
  add('PMH', h.pmh)
  add('سابقه دارویی', h.med_hx)
  add('آلرژی', h.allergy_hx)
  add('FH', h.family_hx)
  add('سابقه دیالیز', h.dialysis_hx)
  add('سابقه پیوند', h.transplant_hx)
  const v = c.vitals ?? {}
  add('علائم حیاتی', [v.bp && `BP ${v.bp}`, v.hr && `HR ${v.hr}`, v.rr && `RR ${v.rr}`, v.temp && `T ${v.temp}`, v.spo2 && `SpO2 ${v.spo2}`].filter(Boolean).join('، '))
  add('معاینه', Object.entries(c.exam ?? {}).map(([k, x]) => `${k}: ${x}`).join(' | '))
  if (Array.isArray(c.growth) && c.growth.length)
    add('رشد/BP اخیر', c.growth.slice(0, 3).map((g) => `${g.days_ago} روز پیش: ${g.weight_kg ?? '-'}kg، ${g.height_cm ?? '-'}cm، BP ${g.bp ?? '-'}`).join(' ؛ '))
  const meds = (c.medications ?? []).filter((m) => m.active !== false)
  if (meds.length)
    L.push('داروهای فعال:\n' + meds.map((m) => `- ${m.name} ${m.dose ?? ''}${m.dose_per_kg ? ` (${m.dose_per_kg}/kg)` : ''} ${m.route ?? ''} ${m.freq ?? ''}${m.indication ? ' — ' + m.indication : ''}${m.renal_adj ? ` [renal adj: ${m.renal_adj}]` : ''}`).join('\n'))
  if (Array.isArray(c.labs) && c.labs.length) {
    const by = new Map<number, string[]>()
    for (const l of c.labs) {
      const k = l.days_ago ?? 0
      if (!by.has(k)) by.set(k, [])
      by.get(k)!.push(`${l.test} ${l.value ?? ''}${l.unit ? ' ' + l.unit : ''}${l.comment ? ` (${l.comment})` : ''}`)
    }
    L.push('آزمایش‌ها:\n' + [...by.entries()].slice(0, 8).map(([d, a]) => `- ${d === 0 ? 'امروز' : `${d} روز پیش`}: ${a.join('، ')}`).join('\n'))
  }
  const notes = c.progress_notes ?? []
  if (notes.length) {
    const n = notes[0]
    add('آخرین progress note', [n.S && `S: ${n.S}`, n.O && `O: ${n.O}`, n.A && `A: ${n.A}`, n.P && `P: ${n.P}`].filter(Boolean).join(' | '))
  }
  return L.join('\n')
}

export interface ToolCtx {
  db: RpcDb
  reg: Registry
  chapterId: string | null
  /** chapters linked to the conversation's Topic Hub topic — searched first */
  topicChapterIds: string[]
  step: (t: string) => void
}

// Tool arguments come straight from the model, so every field is checked before use.
export async function runTool(name: string, rawInput: unknown, ctx: ToolCtx): Promise<unknown> {
  const input: Record<string, unknown> = rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {}
  const { db, reg, step } = ctx
  switch (name) {
    case 'search_library': {
      const terms = cleanTerms(input?.terms)
      if (!terms.length) return { error: 'terms required' }
      step(`کتاب‌ها: ${terms.join('، ')}`)
      const chapter = input?.chapter_only && ctx.chapterId ? ctx.chapterId : null
      const q = terms.join(' ')
      let data: LibraryRow[] | null
      if (!chapter && ctx.topicChapterIds.length) {
        // Topic Hub: the topic's own chapters first (3 each), then the whole library
        const scoped = await Promise.all(
          ctx.topicChapterIds.slice(0, 8).map((c) => db.rpc('search_library', { q, chapter: c, k: 3 })),
        )
        const global = await db.rpc('search_library', { q, chapter: null, k: 6 })
        if (global.error) throw global.error
        const seen = new Set<string>()
        const merged: LibraryRow[] = []
        const topicRows = scoped.flatMap((r) => (r.data ?? []) as (LibraryRow & { score?: number })[]).sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
        for (const r of [...topicRows, ...((global.data ?? []) as LibraryRow[])]) {
          if (seen.has(r.chunk_id)) continue
          seen.add(r.chunk_id)
          merged.push(r)
        }
        data = merged.slice(0, 8)
      } else {
        const res = await db.rpc('search_library', { q, chapter, k: 6 })
        if (res.error) throw res.error
        data = res.data as LibraryRow[] | null
      }
      if (!data?.length) return { results: [], note: NOT_FOUND }
      return {
        results: data.map((r: LibraryRow) => {
          const heading = stripHeading(r.heading)
          const text = String(r.content).slice(0, 2500)
          const id = reg.add({
            key: `lib|${r.chunk_id}`,
            kind: 'lib',
            label: chapterLabel(r),
            heading,
            chapterId: r.chapter_id,
            anchor: r.anchor,
            text,
          })
          return {
            id,
            source: `${chapterLabel(r)} — ${r.chapter_title}`,
            section: heading,
            chapter_id: r.chapter_id,
            part_number: r.part_number,
            section_index: r.section_idx,
            text,
          }
        }),
      }
    }
    case 'search_cards': {
      const terms = cleanTerms(input?.terms)
      if (!terms.length) return { error: 'terms required' }
      step(`کارت‌ها: ${terms.join('، ')}`)
      const { data, error } = await db.rpc('search_cards', { q: terms.join(' '), k: 8 })
      if (error) throw error
      if (!data?.length) return { results: [], note: NOT_FOUND }
      return {
        results: data.map((r: CardRow) => {
          const text = `Q: ${r.front}\nA: ${r.back ?? ''}`.slice(0, 900)
          const label = `کارت · ${r.chapter_title ?? ''}`
          const id = reg.add({
            key: `card|${r.card_id}`,
            kind: 'card',
            label,
            heading: String(r.front).slice(0, 90),
            chapterId: r.chapter_id,
            anchor: r.section_number ? `s${r.section_number}` : null,
            text,
          })
          return { id, source: label, text }
        }),
      }
    }
    case 'search_questions': {
      const terms = cleanTerms(input?.terms)
      if (!terms.length) return { error: 'terms required' }
      step(`بانک سؤال: ${terms.join('، ')}`)
      const { data, error } = await db.rpc('search_questions', { q: terms.join(' '), k: 5 })
      if (error) throw error
      if (!data?.length) return { results: [], note: NOT_FOUND }
      return {
        results: data.map((r: QuestionRow) => {
          const opts = Array.isArray(r.options) ? r.options : []
          const text = `${r.question}\n${opts.map((o: string, i: number) => `${i === r.correct_index ? '✓' : '·'} ${o}`).join('\n')}\n${r.explanation ?? ''}`.slice(0, 1200)
          const label = `بانک سؤال · ${r.chapter_title ?? r.topic ?? ''}`
          const id = reg.add({
            key: `q|${r.question_id}`,
            kind: 'q',
            label,
            heading: String(r.question).slice(0, 90),
            chapterId: r.chapter_id,
            anchor: null,
            text,
          })
          return { id, source: label, text }
        }),
      }
    }
    case 'chapter_outline': {
      const chapterId = isUuid(input?.chapter_id) ? input.chapter_id : ctx.chapterId
      if (!chapterId) return { error: 'no chapter attached; pass chapter_id from a search result or use search_library' }
      step('فهرست فصل')
      const { data, error } = await db.rpc('chapter_outline', { chapter: chapterId })
      if (error) throw error
      return {
        chapter_id: chapterId,
        sections: (data ?? []).map((r: OutlineRow) => ({ part_number: r.part_number, index: r.section_idx, heading: stripHeading(r.heading), chars: r.chars })),
      }
    }
    case 'read_section': {
      const chapterId = isUuid(input?.chapter_id) ? input.chapter_id : ctx.chapterId
      if (!chapterId) return { error: 'no chapter attached; pass chapter_id' }
      const idx = Number.parseInt(String(input?.index ?? ''), 10)
      if (!Number.isFinite(idx)) return { error: 'index must be an integer' }
      const part = input?.part_number == null ? null : Number.parseInt(String(input.part_number), 10)
      const { data, error } = await db.rpc('get_section', { chapter: chapterId, idx, part: Number.isFinite(part) ? part : null })
      if (error) throw error
      const r = data?.[0]
      if (!r) return { error: 'section not found' }
      const heading = stripHeading(r.heading)
      step(`خواندن: ${heading.slice(0, 50)}`)
      const text = String(r.content).slice(0, 7000)
      const label = chapterLabel(r)
      const id = reg.add({
        key: `sec|${chapterId}|${r.part_number ?? 0}|${r.section_idx}`,
        kind: 'lib',
        label,
        heading,
        chapterId,
        anchor: r.anchor,
        text,
      })
      return { id, source: `${label} — ${r.chapter_title}`, section: heading, text, truncated: String(r.content).length > 7000 }
    }
    case 'drug_reference': {
      const med = cleanTerms([input?.medication])[0]
      if (!med) return { error: 'medication required' }
      const section = String(input?.section ?? 'all')
      step(`جدول دارو: ${med}`)
      const { data, error } = await db.rpc('search_drugs', { q: med, k: 3 })
      if (error) throw error
      if (!data?.length) return { results: [], note: `${NOT_FOUND} (drug table) — try search_formulary or search_library` }
      return {
        results: data.map((r: DrugRow) => {
          const text = drugText(r, section)
          const label = drugSourceLabel(r)
          const id = reg.add({ key: `drug|${r.id}|${section}`, kind: 'drug', label, heading: r.drug_class ?? r.indication ?? '', chapterId: null, anchor: null, text })
          return { id, source: label, text }
        }),
      }
    }
    case 'search_formulary': {
      const terms = cleanTerms(input?.terms)
      if (!terms.length) return { error: 'terms required' }
      const k = Math.max(1, Math.min(20, Number(input?.limit) || 10))
      step(`جستجو در فرمولاری: ${terms.join('، ')}`)
      const { data, error } = await db.rpc('search_formulary', { q: terms.join(' '), k })
      if (error) throw error
      if (!data?.length) return { results: [], note: `${NOT_FOUND} (formulary)` }
      return {
        results: data.map((r: FormularyRow) => {
          const text = String(r.excerpt ?? '').replace(/\{p\.(\d+)\}/g, '[p.$1]')
          const label = drugSourceLabel(r)
          const id = reg.add({ key: `form|${r.id}|${terms.join(' ')}`, kind: 'drug', label, heading: r.drug_class ?? '', chapterId: null, anchor: null, text })
          return { id, medication: r.medication, source: label, all_terms_matched: r.matched_all, excerpt: text }
        }),
      }
    }
    default:
      return { error: `unknown tool ${name}` }
  }
}

/**
 * Citation label for a drug_reference row: Harriet Lane rows (source_key
 * 'hl23:…') keep their book label; rows from another source the clinician
 * added (e.g. an UpToDate monograph, 'utd:…') are labelled with that source.
 */
function drugSourceLabel(r: { medication: string; source_key?: string | null; source?: string | null; source_chapter?: string | null; source_pages?: string | null }): string {
  if (r.source_key?.startsWith('hl23:') || (!r.source_key && r.source?.includes('Harriet Lane')))
    return `Harriet Lane Handbook 23e · ${r.medication} · ${r.source_chapter ?? 'Ch. 30'} · ${r.source_pages ?? ''}`
  if (r.source) return `${r.source} · ${r.source_pages ?? ''}`.trim()
  return `جدول دارویی Nephron · ${r.medication}`
}

// A drug_reference row as citable text. Page markers {p.N} become [p.N] so the
// model can quote the exact page; Chapter 31 rows are flattened to lines.
function drugText(r: DrugRow, section: string): string {
  const out: string[] = []
  const head = [r.medication, r.trade_names && `(${r.trade_names})`, r.drug_class && `— ${r.drug_class}`].filter(Boolean).join(' ')
  out.push(head)
  if (r.source) out.push(`Source: ${r.source}, ${r.source_chapter ?? ''}, ${r.source_pages ?? ''}`)
  const icons = [
    r.pregnancy_category && `pregnancy ${r.pregnancy_category}`,
    r.breastfeeding_category && `breastfeeding ${r.breastfeeding_category}`,
    r.renal_caution && 'kidney: caution/adjust',
    r.hepatic_caution && 'liver: caution/adjust',
    r.pharmacogenomic && 'pharmacogenomics relevant',
  ].filter(Boolean)
  if (icons.length) out.push(`Icons: ${icons.join(', ')}`)
  if (r.see_also) out.push(r.see_also)
  const legacy = ['indication', 'normal_dose', 'pediatric_dose', 'dose_kg', 'max_dose', 'egfr_range', 'frequency']
    .filter((k) => r[k] && !(k === 'indication' && r.source_key))
    .map((k) => `${k}: ${r[k]}`)
  if (legacy.length) out.push(...legacy)
  const mono = String(r.monograph ?? '').replace(/\{p\.(\d+)\}/g, '[p.$1]')
  if (section === 'neonatal') out.push('NEONATAL DOSING:\n' + (r.neonatal_dose ?? 'none listed'))
  else if (section === 'interactions') out.push('INTERACTIONS:\n' + (r.interactions ?? 'none listed in remarks'))
  else if (section !== 'renal' && mono) out.push('MONOGRAPH:\n' + mono.slice(0, section === 'dosing' ? 6000 : 9000) + (mono.length > 9000 ? '\n[…truncated]' : ''))
  if (section === 'all' || section === 'renal' || section === 'dosing') {
    if (r.adjusted_dose && r.source_key?.startsWith('hl23:')) out.push('KIDNEY FAILURE (Harriet Lane Ch. 31):\n' + r.adjusted_dose)
    else if (r.adjusted_dose) out.push(`adjusted_dose: ${r.adjusted_dose}`)
    if ((section === 'renal' || !r.source_key?.startsWith('hl23:')) && r.renal_notes) out.push('Renal remarks in monograph:\n' + r.renal_notes)
  }
  if (r.notes && !r.source_key) out.push(`notes: ${r.notes}`)
  return out.join('\n')
}

/** Drop citation ids the model invented; keep only registered ones. */
export function validateCitations(text: string, reg: Registry): string {
  return text.replace(/\[(S\d+(?:\s*[,،]\s*S\d+)*)\]/g, (_m, g: string) => {
    const ok = g.split(/[,،]/).map((x) => x.trim()).filter((id) => reg.map.has(id))
    return ok.length ? `[${ok.join(', ')}]` : ''
  })
}

/** The registry entries the final text actually cites (stored on ai_messages.sources). */
export function citedSources(text: string, reg: Registry): Record<string, Source> {
  const cited = [...new Set([...text.matchAll(/S\d+/g)].map((m) => m[0]))].filter((id) => reg.map.has(id))
  const sources: Record<string, Source> = {}
  for (const id of cited) sources[id] = reg.map.get(id)!
  return sources
}
