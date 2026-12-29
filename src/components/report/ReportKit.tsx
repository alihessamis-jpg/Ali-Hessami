// Building blocks of the printable report layout (patient «گزارش» tab and the
// consult report view): sections, a summary box, free-text blocks, trend
// charts and lab tables. All text is RTL Persian with English isolated.

import type { ReactNode } from 'react'
import { isLatinOnly, isolateLatinRuns } from '../../lib/bidiText'
import { toPersianDigits, toShamsi } from '../../lib/shamsi'
import {
  buildLabTables,
  categoryLabel,
  formatNumber,
  parseTextBlocks,
  summarizeTrends,
  type InlineSeries,
  type TextBlock,
  type TrendSeries,
} from '../../lib/clinicalReport'
import type { LabEntry } from '../../types/domain'

export function Ltr({ children }: { children: ReactNode }) {
  return <bdi dir="ltr">{children}</bdi>
}

/** Mixed Persian/English text laid out RTL: English runs isolated, an English-only line kept in its own LTR isolate. */
export function Bidi({ text }: { text: string }) {
  if (isLatinOnly(text)) return <bdi dir="ltr">{text}</bdi>
  return <>{isolateLatinRuns(text)}</>
}

export function ReportSection({ n, title, children }: { n?: number; title: string; children: ReactNode }) {
  return (
    <section className="rp-sec">
      <h2>
        {n != null && <span className="rp-n">{toPersianDigits(n)}.</span>} {title}
      </h2>
      {children}
    </section>
  )
}

export function SummaryBox({ tone = 'warn', title, children }: { tone?: 'warn' | 'ok' | 'info'; title?: string; children: ReactNode }) {
  return (
    <div className={`rp-box ${tone}`}>
      {title && <b className="rp-box-t">{title}</b>}
      {children}
    </div>
  )
}

export function Facts({ items }: { items: Array<[string, ReactNode | null | undefined]> }) {
  const shown = items.filter(([, v]) => v != null && v !== '')
  if (!shown.length) return null
  return (
    <dl className="rp-facts">
      {shown.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{typeof v === 'string' ? <Bidi text={v} /> : v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** A free-text field rendered as headings, bullets, numbered items and warning boxes. */
export function TextBlocks({ text, empty }: { text: string | null | undefined; empty?: string }) {
  const blocks = parseTextBlocks(text)
  if (!blocks.length) return empty ? <p className="rp-empty">{empty}</p> : null
  const out: ReactNode[] = []
  let list: { kind: 'ul' | 'ol'; items: TextBlock[] } | null = null
  const flush = () => {
    if (!list) return
    const items = list.items
    const key = `l${out.length}`
    out.push(
      list.kind === 'ul' ? (
        <ul key={key}>{items.map((b, i) => <li key={i}><Bidi text={(b as { text: string }).text} /></li>)}</ul>
      ) : (
        <ol key={key} start={(items[0] as { n: number }).n || 1}>
          {items.map((b, i) => <li key={i}><Bidi text={(b as { text: string }).text} /></li>)}
        </ol>
      ),
    )
    list = null
  }
  blocks.forEach((b, i) => {
    if (b.kind === 'bullet' || b.kind === 'number') {
      const k: 'ul' | 'ol' = b.kind === 'bullet' ? 'ul' : 'ol'
      if (!list || list.kind !== k) {
        flush()
        list = { kind: k, items: [] }
      }
      list.items.push(b)
      return
    }
    flush()
    if (b.kind === 'heading') out.push(<h3 key={i}><Bidi text={b.text} /></h3>)
    else if (b.kind === 'table')
      out.push(
        <div key={i} className="rp-scroll">
          <table className="rp-table">
            <thead>
              <tr>
                {b.head.map((h, j) => (
                  <th key={j} className={j === 0 ? 'l' : undefined}>
                    <Bidi text={h} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, ri) => (
                <tr key={ri}>
                  {b.head.map((_, j) => (
                    <td key={j} className={j === 0 ? 'l' : undefined}>
                      <Bidi text={r[j] ?? ''} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      )
    else if (b.kind === 'key') out.push(<div key={i} className="rp-key">🔑 <Bidi text={b.text} /></div>)
    else if (b.kind === 'warn') out.push(<div key={i} className="rp-warn">⚠️ <Bidi text={b.text} /></div>)
    else out.push(<p key={i}><Bidi text={b.text} /></p>)
  })
  flush()
  return <div className="rp-text">{out}</div>
}

// ── trend chart ─────────────────────────────────────────────────────────────

function dayNum(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

function compact(v: number): string {
  return Math.abs(v) >= 10000 ? `${Math.round(v / 1000)}k` : formatNumber(v)
}

function shortShamsi(iso: string): string {
  const s = toShamsi(iso)
  return s.length >= 10 ? s.slice(5) : s
}

function niceRange(lo: number, hi: number): [number, number] {
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1
    return [lo - pad, hi + pad]
  }
  const pad = (hi - lo) * 0.15
  return [lo - pad, hi + pad]
}

export function TrendChart({ series }: { series: TrendSeries }) {
  const W = 340
  const H = 150
  const L = 34
  const R = 12
  const T = 22
  const B = 26
  const pts = series.points
  const x0 = dayNum(pts[0].date)
  const x1 = dayNum(pts[pts.length - 1].date)
  const [y0, y1] = niceRange(Math.min(...pts.map((p) => p.value)), Math.max(...pts.map((p) => p.value)))
  const X = (iso: string) => (x1 === x0 ? (L + W - R) / 2 : L + ((dayNum(iso) - x0) / (x1 - x0)) * (W - L - R))
  const Y = (v: number) => T + ((y1 - v) / (y1 - y0)) * (H - T - B)
  const ticks = [y0 + (y1 - y0) * 0.1, (y0 + y1) / 2, y1 - (y1 - y0) * 0.1]
  const showLabel = (i: number) => pts.length <= 7 || i === 0 || i === pts.length - 1 || i % Math.ceil(pts.length / 6) === 0
  const last = pts[pts.length - 1]
  return (
    <figure className="rp-chart">
      <figcaption>
        <Ltr>
          {series.label}
          {series.unit ? ` (${series.unit})` : ''}
        </Ltr>
        <span className="rp-chart-last">
          آخرین: <Ltr>{formatNumber(last.value)}</Ltr> · {shortShamsi(last.date)}
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${series.label} trend`} style={{ direction: 'ltr' }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className="rp-grid" />
            <text x={L - 4} y={Y(t) + 3} textAnchor="end" className="rp-tick">
              {compact(Math.abs(t) >= 100 ? Math.round(t) : Math.round(t * 10) / 10)}
            </text>
          </g>
        ))}
        <polyline className="rp-line" fill="none" points={pts.map((p) => `${X(p.date)},${Y(p.value)}`).join(' ')} />
        {pts.map((p, i) => (
          <g key={p.date}>
            <circle cx={X(p.date)} cy={Y(p.value)} r={3.2} className="rp-dot" />
            {showLabel(i) && (
              <>
                <text x={X(p.date)} y={Y(p.value) - 7} textAnchor="middle" className="rp-val">
                  {compact(p.value)}
                </text>
                <text x={X(p.date)} y={H - 8} textAnchor="middle" className="rp-tick">
                  {shortShamsi(p.date)}
                </text>
              </>
            )}
          </g>
        ))}
      </svg>
    </figure>
  )
}

/** A series typed inline in a note (no dates): points in the order written. */
export function InlineChart({ series }: { series: InlineSeries }) {
  const W = 340
  const H = 130
  const L = 34
  const R = 14
  const T = 22
  const B = 18
  const v = series.values
  const [y0, y1] = niceRange(Math.min(...v), Math.max(...v))
  const X = (i: number) => (v.length === 1 ? (L + W - R) / 2 : L + (i / (v.length - 1)) * (W - L - R))
  const Y = (x: number) => T + ((y1 - x) / (y1 - y0)) * (H - T - B)
  return (
    <figure className="rp-chart">
      <figcaption>
        <Ltr>{series.label}</Ltr>
        <span className="rp-chart-last">
          {toPersianDigits(v.length)} نوبت · آخرین: <Ltr>{formatNumber(v[v.length - 1])}</Ltr>
        </span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${series.label} trend`} style={{ direction: 'ltr' }}>
        {[y0 + (y1 - y0) * 0.1, y1 - (y1 - y0) * 0.1].map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={Y(t)} y2={Y(t)} className="rp-grid" />
            <text x={L - 4} y={Y(t) + 3} textAnchor="end" className="rp-tick">
              {compact(Math.abs(t) >= 100 ? Math.round(t) : Math.round(t * 10) / 10)}
            </text>
          </g>
        ))}
        <polyline className="rp-line" fill="none" points={v.map((x, i) => `${X(i)},${Y(x)}`).join(' ')} />
        {v.map((x, i) => (
          <g key={i}>
            <circle cx={X(i)} cy={Y(x)} r={3.2} className="rp-dot" />
            <text x={X(i)} y={Y(x) - 7} textAnchor="middle" className="rp-val">
              {compact(x)}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  )
}

export function InlineCharts({ series }: { series: InlineSeries[] }) {
  if (!series.length) return null
  return (
    <div className="rp-charts">
      {series.map((s) => (
        <InlineChart key={`${s.label}-${s.values.join(',')}`} series={s} />
      ))}
    </div>
  )
}

export function TrendGrid({ series }: { series: TrendSeries[] }) {
  if (!series.length) return <p className="rp-empty">برای رسم روند، حداقل دو نوبت از یک آزمایش لازم است.</p>
  return (
    <div className="rp-charts">
      {series.map((s) => (
        <TrendChart key={s.test} series={s} />
      ))}
    </div>
  )
}

/** Factual line per series: first → last, peak and nadir with dates. */
export function TrendSummaryTable({ series }: { series: TrendSeries[] }) {
  const rows = summarizeTrends(series)
  if (!rows.length) return null
  return (
    <table className="rp-table">
      <thead>
        <tr>
          <th>آزمایش</th>
          <th>اول</th>
          <th>آخر</th>
          <th>بیشترین</th>
          <th>کمترین</th>
          <th>تغییر</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label}>
            <td className="l">
              <Ltr>{r.label}</Ltr>
            </td>
            <td>
              <Ltr>{formatNumber(r.first.value)}</Ltr>
              <small>{shortShamsi(r.first.date)}</small>
            </td>
            <td>
              <Ltr>{formatNumber(r.last.value)}</Ltr>
              <small>{shortShamsi(r.last.date)}</small>
            </td>
            <td>
              <Ltr>{formatNumber(r.peak.value)}</Ltr>
              <small>{shortShamsi(r.peak.date)}</small>
            </td>
            <td>
              <Ltr>{formatNumber(r.nadir.value)}</Ltr>
              <small>{shortShamsi(r.nadir.date)}</small>
            </td>
            <td>
              {r.change == null ? '—' : <Ltr>{`${r.change > 0 ? '+' : ''}${Math.round(r.change * 100)}%`}</Ltr>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function LabTables({ entries }: { entries: LabEntry[] }) {
  const tables = buildLabTables(entries)
  if (!tables.length) return <p className="rp-empty">آزمایشی ثبت نشده است.</p>
  let lastCat = ''
  return (
    <div className="rp-labs">
      {tables.map((t, i) => {
        const showTitle = t.category !== lastCat
        lastCat = t.category
        return (
          <div key={`${t.category}-${i}`} className="rp-lab-block">
            {showTitle && <h3>{categoryLabel(t.category)}</h3>}
            <div className="rp-scroll">
              <table className="rp-table">
                <thead>
                  <tr>
                    <th className="l">آزمایش</th>
                    {t.dates.map((d) => (
                      <th key={d}>{toShamsi(d)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {t.rows.map((r) => (
                    <tr key={r.test}>
                      <td className="l">
                        <Ltr>{r.test}</Ltr>
                        {r.unit && <small className="rp-unit"><Ltr>{r.unit}</Ltr></small>}
                      </td>
                      {t.dates.map((d) => {
                        const c = r.cells[d]
                        return (
                          <td key={d} className={c?.flag ?? ''}>
                            {c ? <Bidi text={c.text} /> : '—'}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function PrintBar({ children }: { children?: ReactNode }) {
  return (
    <div className="rp-bar">
      {children}
      <button type="button" className="np-btn sm" onClick={() => window.print()}>
        چاپ / PDF
      </button>
    </div>
  )
}
