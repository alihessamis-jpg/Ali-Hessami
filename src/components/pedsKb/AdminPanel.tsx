// «مدیریت» — the clinician's own tables behind lab_interpret, order_set and
// development_check (simple forms + CSV import), and the protocol PDF
// uploader that adds a center/domestic protocol to the knowledge base.
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  bulkInsertAdminRows,
  deleteAdminRow,
  deleteProtocolBook,
  listAdminRows,
  listProtocolBooks,
  saveAdminRow,
  uploadProtocol,
  type AdminTable,
  type ProtocolBook,
  type ProtocolKind,
} from '../../lib/api/pedsKb'
import { csvToRecords, KB_KIND_FA, type ColType } from '../../lib/pedsKb'
import { errorText } from '../../lib/pedsKbForm'

interface Col {
  key: string
  label: string
  type: ColType
  required?: boolean
  options?: string[]
  hint?: string
}
interface TableDef {
  table: AdminTable
  title: string
  sub: string
  cols: Col[]
  summary: (r: Record<string, unknown>) => string
}

const DOMAINS = ['gross_motor', 'fine_motor', 'language', 'social_emotional', 'cognitive']
const TABLES: TableDef[] = [
  {
    table: 'kb_lab_ranges',
    title: 'محدوده‌های مرجع آزمایشگاه',
    sub: 'lab_interpret آزمایش‌ها را با همین محدوده‌ها (بر اساس سن و جنس) پرچم می‌زند. سن به روز است (۰ تا ۷۳۰۰ = تا ۲۰ سال).',
    cols: [
      { key: 'analyte', label: 'Analyte', type: 'text', required: true, hint: 'sodium' },
      { key: 'analyte_fa', label: 'نام فارسی', type: 'text' },
      { key: 'aliases', label: 'Aliases (; جدا)', type: 'list', hint: 'na;Na+' },
      { key: 'unit', label: 'Unit', type: 'text', required: true, hint: 'mmol/L' },
      { key: 'sex', label: 'Sex', type: 'text', options: ['any', 'M', 'F'] },
      { key: 'age_min_days', label: 'Age min (days)', type: 'int' },
      { key: 'age_max_days', label: 'Age max (days)', type: 'int' },
      { key: 'low', label: 'Low', type: 'number' },
      { key: 'high', label: 'High', type: 'number' },
      { key: 'critical_low', label: 'Critical low', type: 'number' },
      { key: 'critical_high', label: 'Critical high', type: 'number' },
      { key: 'lab_name', label: 'Lab', type: 'text' },
      { key: 'method', label: 'Method', type: 'text' },
      { key: 'source_note', label: 'منبع', type: 'text' },
    ],
    summary: (r) => `${r.analyte} · ${r.low ?? '–'}–${r.high ?? '–'} ${r.unit ?? ''} · ${r.sex ?? 'any'} · ${r.age_min_days ?? 0}–${r.age_max_days ?? 7300} d`,
  },
  {
    table: 'kb_order_sets',
    title: 'دستورات (Order sets)',
    sub: 'order_set این‌ها را برای یک بیماری برمی‌گرداند. هر خط از «Items» یک دستور است (یا JSON).',
    cols: [
      { key: 'title', label: 'Title', type: 'text', required: true, hint: 'Nephrotic syndrome — admission' },
      { key: 'title_fa', label: 'عنوان فارسی', type: 'text' },
      { key: 'condition', label: 'Condition', type: 'text', hint: 'nephrotic syndrome' },
      { key: 'setting', label: 'Setting', type: 'text', options: ['ward', 'picu', 'nicu', 'er', 'clinic'] },
      { key: 'center', label: 'Center', type: 'text' },
      { key: 'version', label: 'Version', type: 'text' },
      { key: 'is_active', label: 'Active', type: 'bool' },
      { key: 'items', label: 'Items', type: 'json' },
    ],
    summary: (r) => `${r.title}${r.condition ? ` · ${r.condition}` : ''} · ${Array.isArray(r.items) ? r.items.length : 0} items${r.is_active === false ? ' · inactive' : ''}`,
  },
  {
    table: 'kb_milestones',
    title: 'مراحل تکامل',
    sub: 'development_check مراحل مورد انتظار تا سن (اصلاح‌شده) کودک و red flagها را از این جدول نشان می‌دهد.',
    cols: [
      { key: 'domain', label: 'Domain', type: 'text', required: true, options: DOMAINS },
      { key: 'age_months', label: 'Age (months)', type: 'number', required: true },
      { key: 'milestone', label: 'Milestone', type: 'text', required: true },
      { key: 'milestone_fa', label: 'فارسی', type: 'text' },
      { key: 'red_flag', label: 'Red flag', type: 'bool' },
      { key: 'source_note', label: 'منبع', type: 'text' },
    ],
    summary: (r) => `${r.age_months} mo · ${r.domain} · ${r.milestone_fa || r.milestone}${r.red_flag ? ' · 🚩' : ''}`,
  },
]

const toText = (v: unknown, c: Col): string => {
  if (v == null) return ''
  if (c.type === 'list') return Array.isArray(v) ? v.join('; ') : String(v)
  if (c.type === 'json') return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.join('\n') : JSON.stringify(v, null, 1)
  if (c.type === 'bool') return v ? 'true' : 'false'
  return String(v)
}
function fromText(form: Record<string, string>, cols: Col[]): { row: Record<string, unknown>; error: string | null } {
  const row: Record<string, unknown> = {}
  for (const c of cols) {
    const raw = (form[c.key] ?? '').trim()
    if (!raw) {
      if (c.required) return { row, error: `«${c.label}» لازم است` }
      if (c.type === 'json') row[c.key] = []
      else if (c.type === 'list') row[c.key] = []
      else row[c.key] = null
      continue
    }
    if (c.type === 'number' || c.type === 'int') {
      const n = Number(raw)
      if (!Number.isFinite(n)) return { row, error: `«${c.label}» باید عدد باشد` }
      row[c.key] = c.type === 'int' ? Math.round(n) : n
    } else if (c.type === 'bool') row[c.key] = raw === 'true'
    else if (c.type === 'list') row[c.key] = raw.split(/[;|]/).map((x) => x.trim()).filter(Boolean)
    else if (c.type === 'json') {
      try {
        row[c.key] = JSON.parse(raw)
      } catch {
        row[c.key] = raw.split('\n').map((x) => x.trim()).filter(Boolean)
      }
    } else row[c.key] = raw
  }
  // let the database defaults apply instead of NULL for these
  for (const k of ['sex', 'age_min_days', 'age_max_days', 'setting', 'is_active', 'red_flag']) if (row[k] === null) delete row[k]
  return { row, error: null }
}

function TableEditor({ def }: { def: TableDef }) {
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null)
  const [form, setForm] = useState<Record<string, string>>({})
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    setRows(null)
    setForm({})
    setEditing(null)
    listAdminRows(def.table).then(setRows).catch((e) => setError(errorText(e)))
  }, [def.table])

  function edit(r: Record<string, unknown>) {
    setEditing(String(r.id))
    setForm(Object.fromEntries(def.cols.map((c) => [c.key, toText(r[c.key], c)])))
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    const { row, error: err } = fromText(form, def.cols)
    if (err) return setError(err)
    setBusy(true)
    setError(null)
    try {
      const saved = await saveAdminRow(def.table, editing ? { ...row, id: editing } : row)
      setRows((prev) => (editing ? (prev ?? []).map((x) => (x.id === editing ? saved : x)) : [saved, ...(prev ?? [])]))
      setForm({})
      setEditing(null)
      setMsg('ذخیره شد')
    } catch (e2) {
      setError(errorText(e2))
    } finally {
      setBusy(false)
    }
  }

  async function remove(id: string) {
    if (!window.confirm('این ردیف حذف شود؟')) return
    try {
      await deleteAdminRow(def.table, id)
      setRows((prev) => (prev ?? []).filter((x) => x.id !== id))
    } catch (e) {
      setError(errorText(e))
    }
  }

  async function importCsv(file: File) {
    setBusy(true)
    setError(null)
    setMsg(null)
    try {
      const { records, errors } = csvToRecords(await file.text(), Object.fromEntries(def.cols.map((c) => [c.key, c.type])))
      const missing = records.findIndex((r) => def.cols.some((c) => c.required && (r[c.key] == null || r[c.key] === '')))
      if (missing >= 0) throw new Error(`ردیف ${missing + 2}: ستون‌های لازم (${def.cols.filter((c) => c.required).map((c) => c.key).join(', ')}) خالی است`)
      const bad = errors.filter((x) => !x.startsWith('ستون‌های ناشناخته'))
      if (bad.length) throw new Error(bad.slice(0, 5).join(' · '))
      const n = await bulkInsertAdminRows(def.table, records)
      setRows(await listAdminRows(def.table))
      setMsg(`${n} ردیف وارد شد${errors.length ? ` — ${errors[0]}` : ''}`)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  const header = def.cols.map((c) => c.key).join(',')
  const shown = useMemo(() => (rows ?? []).filter((r) => !filter || def.summary(r).toLowerCase().includes(filter.toLowerCase())), [rows, filter, def])

  return (
    <>
      <form className="kb-card" onSubmit={(e) => void save(e)}>
        <h3>
          {def.title}
          <span className="kb-chip">{rows ? rows.length : '…'}</span>
        </h3>
        <p className="kb-sub">{def.sub}</p>
        <div className="kb-fields">
          {def.cols.map((c) => (
            <label key={c.key} className="kb-field" style={c.type === 'json' ? { gridColumn: '1 / -1' } : undefined}>
              {c.label}
              {c.required ? ' *' : ''}
              {c.type === 'bool' ? (
                <select value={form[c.key] ?? ''} onChange={(e) => setForm({ ...form, [c.key]: e.target.value })}>
                  <option value="">—</option>
                  <option value="true">بله</option>
                  <option value="false">خیر</option>
                </select>
              ) : c.options ? (
                <select value={form[c.key] ?? ''} onChange={(e) => setForm({ ...form, [c.key]: e.target.value })}>
                  <option value="">—</option>
                  {c.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : c.type === 'json' ? (
                <textarea dir="auto" placeholder="یک دستور در هر خط" value={form[c.key] ?? ''} onChange={(e) => setForm({ ...form, [c.key]: e.target.value })} />
              ) : (
                <input dir="auto" placeholder={c.hint} inputMode={c.type === 'number' || c.type === 'int' ? 'decimal' : 'text'} value={form[c.key] ?? ''} onChange={(e) => setForm({ ...form, [c.key]: e.target.value })} />
              )}
            </label>
          ))}
        </div>
        <div className="kb-row">
          <button type="submit" className="kb-btn" disabled={busy}>
            {editing ? 'ذخیره تغییرات' : 'افزودن'}
          </button>
          {editing && (
            <button type="button" className="kb-btn ghost" onClick={() => { setEditing(null); setForm({}) }}>
              انصراف
            </button>
          )}
          <label className="kb-btn ghost" style={{ display: 'inline-flex', alignItems: 'center' }}>
            ورود از CSV
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importCsv(f) }} />
          </label>
        </div>
        <details>
          <summary className="kb-sub">قالب CSV</summary>
          <pre className="kb-pre">{header}</pre>
          <p className="kb-sub">ردیف اول نام ستون‌ها. فهرست‌ها با «;» جدا شوند. bool: true/false. ستون‌های لازم: {def.cols.filter((c) => c.required).map((c) => c.key).join(', ')}</p>
        </details>
        {error && <div className="kb-error">{error}</div>}
        {msg && <div className="kb-note" style={{ color: '#16865e', background: '#e5f5ee' }}>{msg}</div>}
      </form>

      <section className="kb-card">
        <input className="kb-input" dir="auto" placeholder="فیلتر…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        {rows && !rows.length && <p className="kb-sub">هنوز ردیفی ثبت نشده.</p>}
        <ul className="kb-list">
          {shown.map((r) => (
            <li key={String(r.id)} className="kb-item">
              <div className="kb-item-head">
                <span className="kb-snip" dir="auto" style={{ flex: 1 }}>
                  {def.summary(r)}
                </span>
                <span className="kb-row">
                  <button type="button" className="kb-btn ghost sm" onClick={() => edit(r)}>
                    ویرایش
                  </button>
                  <button type="button" className="kb-btn danger sm" onClick={() => void remove(String(r.id))}>
                    حذف
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

function ProtocolUploader() {
  const [books, setBooks] = useState<ProtocolBook[] | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<ProtocolKind>('center_protocol')
  const [org, setOrg] = useState('')
  const [year, setYear] = useState('')
  const [progress, setProgress] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    listProtocolBooks().then(setBooks).catch((e) => setError(errorText(e)))
  }, [])

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!file || !title.trim()) return
    setBusy(true)
    setError(null)
    try {
      const r = await uploadProtocol(file, { title, kind, organization: org, year: year ? Number(year) : null }, setProgress)
      setProgress(`ذخیره شد: ${r.pages} صفحه (${r.textPages} صفحه متن‌دار) — حالا در جستجو و دستیار پیدا می‌شود.`)
      setFile(null)
      setTitle('')
      setBooks(await listProtocolBooks())
    } catch (e2) {
      setError(errorText(e2))
      setProgress(null)
    } finally {
      setBusy(false)
    }
  }

  async function remove(b: ProtocolBook) {
    if (!window.confirm(`«${b.title}» و همهٔ متن آن از پایگاه دانش حذف شود؟`)) return
    try {
      await deleteProtocolBook(b.id)
      setBooks((prev) => (prev ?? []).filter((x) => x.id !== b.id))
    } catch (e) {
      setError(errorText(e))
    }
  }

  return (
    <>
      <form className="kb-card" onSubmit={(e) => void submit(e)}>
        <h3>افزودن پروتکل (PDF)</h3>
        <p className="kb-sub">متن PDF روی همین دستگاه خوانده می‌شود، صفحه‌به‌صفحه با شمارهٔ صفحه ذخیره و مثل بقیهٔ کتاب‌ها بخش‌بندی می‌شود. PDF اسکن‌شده (بدون متن) پذیرفته نمی‌شود.</p>
        <div className="kb-fields">
          <label className="kb-field" style={{ gridColumn: '1 / -1' }}>
            فایل PDF *
            <input type="file" accept="application/pdf,.pdf" onChange={(e) => { const f = e.target.files?.[0] ?? null; setFile(f); if (f && !title) setTitle(f.name.replace(/\.pdf$/i, '')) }} />
          </label>
          <label className="kb-field" style={{ gridColumn: '1 / -1' }}>
            عنوان *
            <input dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label className="kb-field">
            سطح
            <select value={kind} onChange={(e) => setKind(e.target.value as ProtocolKind)}>
              <option value="center_protocol">{KB_KIND_FA.center_protocol}</option>
              <option value="domestic_protocol">{KB_KIND_FA.domestic_protocol}</option>
            </select>
          </label>
          <label className="kb-field">
            سازمان / مرکز
            <input dir="auto" value={org} onChange={(e) => setOrg(e.target.value)} />
          </label>
          <label className="kb-field">
            سال
            <input dir="ltr" inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} />
          </label>
        </div>
        <button type="submit" className="kb-btn" style={{ alignSelf: 'flex-start' }} disabled={!file || !title.trim() || busy}>
          {busy ? '…' : 'بارگذاری'}
        </button>
        {progress && <div className="kb-sub">{progress}</div>}
        {error && <div className="kb-error">{error}</div>}
      </form>
      <section className="kb-card">
        <h3>
          پروتکل‌های ثبت‌شده <span className="kb-chip">{books ? books.length : '…'}</span>
        </h3>
        {books && !books.length && <p className="kb-sub">هنوز پروتکلی اضافه نشده.</p>}
        <ul className="kb-list">
          {books?.map((b) => (
            <li key={b.id} className="kb-item">
              <div className="kb-item-head">
                <span dir="auto" style={{ flex: 1 }}>
                  <b>{b.title}</b>
                  <span className="kb-src">
                    {b.organization ? ` · ${b.organization}` : ''}
                    {b.year ? ` · ${b.year}` : ''}
                    {b.totalPages ? ` · ${b.totalPages} ص` : ''}
                  </span>
                </span>
                <span className="kb-row">
                  <span className="kb-chip">{KB_KIND_FA[b.kind] ?? b.kind}</span>
                  <button type="button" className="kb-btn danger sm" onClick={() => void remove(b)}>
                    حذف
                  </button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </>
  )
}

export function AdminPanel() {
  const [which, setWhich] = useState<AdminTable | 'protocols'>('kb_lab_ranges')
  const def = TABLES.find((t) => t.table === which)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="kb-chips">
        {TABLES.map((t) => (
          <button key={t.table} type="button" className={`kb-chip ${which === t.table ? 'on' : ''}`} onClick={() => setWhich(t.table)}>
            {t.title}
          </button>
        ))}
        <button type="button" className={`kb-chip ${which === 'protocols' ? 'on' : ''}`} onClick={() => setWhich('protocols')}>
          پروتکل‌ها (PDF)
        </button>
      </div>
      {def ? <TableEditor key={def.table} def={def} /> : <ProtocolUploader />}
    </div>
  )
}
