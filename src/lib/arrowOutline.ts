// Parses the second kind of chapter-note mind map: an indented outline of
// "→" steps inside a fenced code block, e.g.
//
//   Water homeostasis (AVP، osmoreceptor، AQP2)
//   → Hyponatremia: pathogenesis → diagnosis → SIAD vs CSW
//      → hospital-acquired → encephalopathy
//   → Hypernatremia: pathogenesis → diagnosis → Diabetes Insipidus
//
// or a whole chapter outline as one long chain ("تعریف → فازها → … ").
// In a <pre> these wrap apart on a phone and the Persian/English mix
// scrambles. We turn them into an ordered list of steps (a "flow") with
// sub-items, which MindMapView draws as numbered rows joined by arrows.
//
// Pure, no DOM. Returns null when the block isn't such an outline; the
// caller then keeps the plain code block.

import type { MindMap, MindMapNode } from './asciiTree'

interface Line {
  indent: number
  text: string
}

const LEAD_ARROW = /^→\s*/

/**
 * True when a code block is an outline of "→" steps: lines that start with →
 * (two or more, or one under a heading line), and no 2-D arrow drawing.
 */
export function looksLikeArrowOutline(text: string): boolean {
  if (/[↓↑↙↘┌│]/.test(text)) return false
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const led = lines.filter((l) => LEAD_ARROW.test(l)).length
  return led >= 2 || (led === 1 && lines.length >= 3 && !LEAD_ARROW.test(lines[0]))
}

function openParens(t: string): number {
  return (t.match(/[([]/g)?.length ?? 0) - (t.match(/[)\]]/g)?.length ?? 0)
}

/** Splits on → that are not inside brackets: "A (x → y) → B" gives ["A (x → y)", "B"]. */
function splitChain(text: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of Array.from(text)) {
    if (ch === '(' || ch === '[') depth++
    if ((ch === ')' || ch === ']') && depth > 0) depth--
    if (ch === '→' && depth === 0) {
      out.push(cur.trim())
      cur = ''
    } else cur += ch
  }
  out.push(cur.trim())
  return out.filter(Boolean)
}

/** "label: rest" with a short label before the first arrow. */
function labelOf(text: string): { label: string; rest: string } | null {
  const m = /^([^:→]{1,48}?)\s*[:：]\s*(.*)$/.exec(text)
  if (!m) return null
  if (openParens(m[1]) !== 0) return null
  return { label: m[1].trim(), rest: m[2].trim() }
}

function cleanLines(text: string): Line[] {
  const lines: Line[] = []
  for (const raw of text.split('\n')) {
    const t = raw.replace(/\s*\{#[^}]+\}\s*$/, '').replace(/\s+$/, '')
    if (!t.trim()) {
      lines.push({ indent: -1, text: '' }) // blank: kept as a section break
      continue
    }
    if (/^\s*!\[[^\]]*\]\([^)]*\)/.test(t)) continue // figure markup: the caption line below stays
    if (/^\s*\*[^*]+\*\s*$/.test(t)) continue // its caption: the step above already names the figure
    const indent = t.length - t.trimStart().length
    lines.push({ indent, text: t.trim().replace(/^[◦•▪·-]\s+/, '• ') })
  }
  return lines
}

interface Item {
  indent: number
  text: string
  arrow: boolean
  children: Item[]
}

function isContinuation(prev: string, next: string): boolean {
  if (LEAD_ARROW.test(next) || /^•/.test(next)) return false
  if (openParens(prev) > 0) return true
  if (/[,،+/&\-–]$/.test(prev)) return true
  if (/^\(/.test(next)) return true
  return false
}

function toNode(it: Item): MindMapNode {
  const lab = labelOf(it.text)
  const children = it.children.map(toNode)
  if (lab && lab.rest) return { title: lab.label, body: [lab.rest], children }
  if (lab) return { title: lab.label, body: [], children }
  return { title: it.text, body: [], children }
}

/** A top-level line becomes one or more steps: a bare chain "A → B → C" is three. */
function stepsOf(it: Item): MindMapNode[] {
  if (labelOf(it.text)) return [toNode(it)]
  const parts = splitChain(it.text)
  if (parts.length <= 1) return [toNode(it)]
  const nodes: MindMapNode[] = parts.map((p) => ({ title: p, body: [], children: [] }))
  nodes[nodes.length - 1].children = it.children.map(toNode)
  return nodes
}

export function parseArrowOutline(text: string): MindMap | null {
  if (!looksLikeArrowOutline(text)) return null
  const lines = cleanLines(text)
  const arrowIndents = lines.filter((l) => l.indent >= 0 && LEAD_ARROW.test(l.text)).map((l) => l.indent)
  const base = Math.min(...arrowIndents)

  // Group into sections: a line left of the arrows (or after a blank line,
  // ending in ":") heads a section.
  const sections: { title: string; items: Item[] }[] = [{ title: '', items: [] }]
  let rootTitle = ''
  let prev: Item | null = null
  let stack: Item[] = []
  let first = true

  for (const l of lines) {
    if (l.indent < 0) {
      prev = null
      continue
    }
    const arrow = LEAD_ARROW.test(l.text)
    const body = l.text.replace(LEAD_ARROW, '')
    const section = sections[sections.length - 1]

    // Wrapped tail of the previous line.
    if (prev && l.indent > prev.indent && !arrow && isContinuation(prev.text, body)) {
      prev.text += ' ' + body
      continue
    }

    if (l.indent < base || (!arrow && l.indent <= base && first && !/→/.test(body)) || (!arrow && /[:：]$/.test(body) && l.indent <= base && prev === null)) {
      // A heading: the map's title (first one) or a section heading.
      if (first && !rootTitle && sections.length === 1 && !section.items.length) rootTitle = body.replace(/[:：]$/, '')
      else sections.push({ title: body.replace(/[:：]$/, ''), items: [] })
      first = false
      prev = null
      stack = []
      continue
    }
    if (first && !arrow && l.indent <= base && /→/.test(body) && /[:=]/.test(splitChain(body)[0]) && !section.items.length) {
      // "Water handling: AVP → AVPR2 → …" or "Cystinosis = AR → …" opening the map: its title line.
      rootTitle = body
      first = false
      prev = null
      continue
    }
    first = false

    const item: Item = { indent: l.indent, text: body, arrow, children: [] }
    while (stack.length && stack[stack.length - 1].indent >= l.indent) stack.pop()
    const parent = stack[stack.length - 1]
    if (!parent || l.indent <= base) {
      section.items.push(item)
      stack = [item]
    } else if (arrow && splitChain(parent.text).length > 1 && !parent.children.length && !labelOf(parent.text)) {
      // "→ more of the same chain" on the next line, indented.
      parent.text += ' → ' + body
      prev = parent
      continue
    } else if (arrow && splitChain(parent.text).length > 1 && labelOf(parent.text) && !parent.children.length) {
      parent.text += ' → ' + body
      prev = parent
      continue
    } else {
      parent.children.push(item)
      stack.push(item)
    }
    prev = item
  }

  const toSteps = (items: Item[]) => items.flatMap(stepsOf)
  let title = rootTitle
  let steps = toSteps(sections[0].items)
  const later = sections
    .slice(1)
    .map((s) => ({ title: s.title, children: toSteps(s.items) }))
    .filter((s) => s.children.length)
  if (!steps.length && later.length) {
    // Map opens straight with a section heading: that section is the main one.
    const head = later.shift()!
    title = title ? `${title} — ${head.title}` : head.title
    steps = head.children
  }
  const count = (ns: MindMapNode[]): number => ns.reduce((n, c) => n + 1 + count(c.children), 0)
  if (count(steps) + later.reduce((n, s) => n + count(s.children), 0) < 2) return null
  return { kind: 'flow', root: { title, body: [], children: steps }, stages: later, notes: [] }
}
