// «جستجو در پروتکل‌ها» — search_kb over every source, grouped by authority
// level (center protocol → domestic protocol → pharmacopoeia → guideline → book).
import { useState, type FormEvent } from 'react'
import { searchKnowledgeBase } from '../../lib/api/pedsKb'
import { groupByAuthority, KB_KIND_FA, KB_KINDS, pagesLabel, type KbHit, type KbKind } from '../../lib/pedsKb'
import { errorText } from '../../lib/pedsKbForm'

const TONE: Record<KbKind, string> = { center_protocol: 'dark', domestic_protocol: 'blue', pharmacopoeia: 'green', guideline: 'amber', book: '', conference: '' }

/** **bold** markers from the server snippet → <b>. */
function Snippet({ text }: { text: string }) {
  const parts = text.split('**')
  return (
    <div className="kb-snip" dir="auto">
      {parts.map((p, i) => (i % 2 ? <b key={i}>{p}</b> : <span key={i}>{p}</span>))}
    </div>
  )
}

export function ProtocolSearchPanel() {
  const [q, setQ] = useState('')
  const [kinds, setKinds] = useState<KbKind[]>([])
  const [hits, setHits] = useState<KbHit[] | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!q.trim()) return
    setBusy(true)
    setError(null)
    try {
      setHits(await searchKnowledgeBase(q.trim(), kinds, 25))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }
  const toggle = (k: KbKind) => setKinds((ks) => (ks.includes(k) ? ks.filter((x) => x !== k) : [...ks, k]))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <form className="kb-card" onSubmit={(e) => void submit(e)}>
        <h3>جستجو در پروتکل‌ها و منابع</h3>
        <p className="kb-sub">ترتیب اعتبار: پروتکل مرکز ← پروتکل کشوری ← فارماکوپه ← گایدلاین ← کتاب. اگر منابع اختلاف دارند، منبع بالاتر ملاک است.</p>
        <div className="kb-row">
          <input className="kb-input" dir="auto" style={{ flex: 1, minWidth: 180 }} placeholder="مثلاً nephrotic syndrome prednisolone" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="kb-btn" type="submit" disabled={!q.trim() || busy}>
            {busy ? '…' : 'جستجو'}
          </button>
        </div>
        <div className="kb-chips">
          {KB_KINDS.map((k) => (
            <button key={k} type="button" className={`kb-chip ${kinds.includes(k) ? 'on' : ''}`} onClick={() => toggle(k)}>
              {KB_KIND_FA[k]}
            </button>
          ))}
        </div>
      </form>
      {error && <div className="kb-error">{error}</div>}
      {hits && !hits.length && <p className="kb-sub">نتیجه‌ای پیدا نشد.</p>}
      {hits &&
        groupByAuthority(hits).map((g, gi) => (
          <section key={g.kind} className="kb-card">
            <h3>
              <span className={`kb-chip ${TONE[g.kind]}`}>
                سطح {gi + 1} · {KB_KIND_FA[g.kind]}
              </span>
              <span className="kb-chip">{g.hits.length}</span>
            </h3>
            <ul className="kb-list">
              {g.hits.map((h) => (
                <li key={h.chunkId} className="kb-item">
                  <div className="kb-item-head">
                    <span className="kb-src">
                      <b style={{ color: '#0f1b2d' }}>{h.bookTitle}</b>
                      {h.organization ? ` · ${h.organization}` : ''}
                      {h.pageFrom != null ? ` · ص ${pagesLabel(h.pageFrom, h.pageTo)}` : ''}
                    </span>
                    <span className={`kb-chip ${TONE[h.kind]}`}>{KB_KIND_FA[h.kind] ?? h.kind}</span>
                  </div>
                  {h.heading && <span className="kb-src" dir="auto">{h.heading}</span>}
                  {open === h.chunkId ? <div className="kb-snip" dir="auto">{h.content}</div> : <Snippet text={h.snippet || h.content.slice(0, 300)} />}
                  <button type="button" className="kb-btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(open === h.chunkId ? null : h.chunkId)}>
                    {open === h.chunkId ? 'بستن' : 'متن کامل'}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
    </div>
  )
}
