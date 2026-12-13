// Parses the box-drawing "mind maps" that imported chapter notes carry in
// fenced code blocks, e.g.
//
//                 بیماری عروقی کلیه
//                         │
//   ┌─────────────────────┼─────────────────┐
//   │                     │                 │
// متابولیک/            آسیب اندوتلیال     سایر عروقی
//
// Shown as-is in a <pre>, these break on a phone: lines wrap, and Persian
// letters have no fixed width, so the columns never line up and you can't
// tell which item hangs under which branch. Instead we read the layout once
// (which text sits under which ┌ ┬ ┼ ┐ corner, by column position in the
// source) and return a real tree that the UI draws as nested cards.
//
// Pure, no DOM. Returns null whenever the block doesn't look like a tree we
// can read reliably -- the caller then falls back to the plain code block.

export interface MindMap {
  /** 'tree': branches side by side (box drawing). 'flow': numbered steps in order (→ outline). */
  kind: 'tree' | 'flow'
  root: MindMapNode
  /** Later rows of branches that hang off a line spanning the whole map. */
  stages: { title: string; children: MindMapNode[] }[]
  /** Full-width lines under the tree (footnotes, take-home lines). */
  notes: string[]
}

export interface MindMapNode {
  /** First line of the node (joined with a wrapped continuation). */
  title: string
  /** Remaining lines in source order; '↓' marks a vertical "leads to" step. */
  body: string[]
  children: MindMapNode[]
}

interface Lane {
  x: number
  lines: string[]
  children: Lane[]
}

const BRANCH_START = '┌'
const BRANCH_END = '┐'
const BRANCH_INNER = new Set(['─', '┬', '┴', '┼'])
const CHILD_MARKS = new Set(['┌', '┬', '┼', '┐'])
const DROP_MARKS = new Set(['┴', '┼'])
const ARROW_ONLY = /^[│|↓▼┃]+$/

/** True when a code block's text looks like a branching box-drawing tree. */
export function looksLikeAsciiTree(text: string): boolean {
  return /┌[─┬┴┼]*┐/.test(text)
}

interface Span {
  start: number
  end: number // inclusive
}

function findBranchSpans(chars: string[]): Span[] {
  const spans: Span[] = []
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== BRANCH_START) continue
    let j = i + 1
    while (j < chars.length && BRANCH_INNER.has(chars[j])) j++
    if (j < chars.length && chars[j] === BRANCH_END && j > i + 1) {
      spans.push({ start: i, end: j })
      i = j
    }
  }
  return spans
}

interface Segment {
  start: number
  end: number // exclusive
  text: string
}

/** Text runs separated by 2+ spaces, with their code-point positions. */
function segmentsOf(chars: string[]): Segment[] {
  const segs: Segment[] = []
  let i = 0
  while (i < chars.length) {
    while (i < chars.length && chars[i] === ' ') i++
    if (i >= chars.length) break
    const start = i
    let end = i
    while (end < chars.length) {
      if (chars[end] === ' ' && (end + 1 >= chars.length || chars[end + 1] === ' ')) break
      end++
    }
    segs.push({ start, end, text: chars.slice(start, end).join('') })
    i = end
  }
  return segs
}

function cleanLine(text: string): string {
  return text
    .replace(/^[├└]─+\s*/, '• ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Index of the lane a position belongs to (lanes sorted by x). */
function laneIndexFor(pos: number, lanes: Lane[]): number {
  let idx = 0
  for (let j = 1; j < lanes.length; j++) {
    if (pos >= lanes[j].x - 2) idx = j
  }
  return idx
}

/** Lanes whose corner sits inside a text run. */
function lanesInside(start: number, end: number, lanes: Lane[]): number[] {
  const out: number[] = []
  lanes.forEach((l, j) => {
    if (l.x >= start - 1 && l.x < end - 1) out.push(j)
  })
  return out
}

/**
 * The lane a run of text belongs to. Text is often centred under its corner
 * rather than starting at it, so a corner early inside the run wins; otherwise the
 * corner nearest to where the text starts.
 */
function laneForRun(start: number, end: number, lanes: Lane[]): number {
  // Only a corner in the first half of the run: one further right is the
  // next column that this text merely runs up to.
  const inside = lanesInside(start, end, lanes).filter((j) => lanes[j].x - start <= (end - start) / 2)
  if (inside.length) return inside[0]
  let best = 0
  let bestDist = Infinity
  lanes.forEach((l, j) => {
    const d = Math.abs(l.x - start)
    if (d < bestDist) {
      bestDist = d
      best = j
    }
  })
  return best
}

/** A run reaching over two or more corners is split into words, each placed on its own. */
function placeRun(seg: Segment, chars: string[], lanes: Lane[]): { lane: number; text: string }[] {
  if (lanesInside(seg.start, seg.end, lanes).length < 2) return [{ lane: laneForRun(seg.start, seg.end, lanes), text: seg.text }]
  const out: { lane: number; text: string }[] = []
  let i = seg.start
  while (i < seg.end) {
    while (i < seg.end && chars[i] === ' ') i++
    let j = i
    while (j < seg.end && chars[j] !== ' ') j++
    if (j > i) {
      const lane = laneForRun(i, j, lanes)
      const word = chars.slice(i, j).join('')
      const last = out[out.length - 1]
      if (last && last.lane === lane) last.text += ' ' + word
      else out.push({ lane, text: word })
    }
    i = j
  }
  return out
}

function pushLine(lane: Lane, text: string) {
  if (ARROW_ONLY.test(text)) {
    if (lane.lines.length > 0 && lane.lines[lane.lines.length - 1] !== '↓') lane.lines.push('↓')
    return
  }
  const t = cleanLine(text)
  if (t) lane.lines.push(t)
}

function openParens(t: string): number {
  return (t.match(/\(/g)?.length ?? 0) - (t.match(/\)/g)?.length ?? 0)
}

/** True when `next` is the wrapped tail of `prev` (one phrase broken across lines). */
function continues(prev: string, next: string): boolean {
  if (next === '↓' || prev === '↓') return false
  if (/^[•\-–]\s|^\d+[.:)]/.test(next)) return false
  if (openParens(prev) > 0) return true
  if (/[,،/+\-–→&]$/.test(prev)) return true
  if (/^[a-z]/.test(next) && /[A-Za-z]$/.test(prev)) return true
  return false
}

function joinWrapped(lines: string[]): string[] {
  const out: string[] = []
  for (const l of lines) {
    const prev = out[out.length - 1]
    // The header only takes an obvious tail ("Arterionephro-" + "sclerosis"),
    // not a next item that happens to start in lower case.
    const ok = prev !== undefined && continues(prev, l) && (out.length > 1 || !/^[a-z]/.test(l) || /-$/.test(prev))
    if (ok) {
      out[out.length - 1] = /[A-Za-z]-$/.test(prev) && /^[a-z]/.test(l) ? prev.slice(0, -1) + l : prev + ' ' + l
    } else out.push(l)
  }
  return out
}

function toNode(lane: Lane): MindMapNode {
  const lines = joinWrapped(lane.lines)
  while (lines.length && lines[lines.length - 1] === '↓') lines.pop()
  while (lines.length && lines[0] === '↓') lines.shift()
  let title = lines.shift() ?? ''
  // A short "(…)" right under the header belongs to it: "آسیب اندوتلیال (TMA spectrum)".
  if (lines.length && /^\(.*\)$/.test(lines[0]) && lines[0].length <= 24) title += ' ' + lines.shift()
  while (lines.length && lines[0] === '↓') lines.shift()
  return { title, body: lines, children: lane.children.map(toNode) }
}

function countText(node: MindMapNode): number {
  return (
    node.title.length +
    node.body.filter((l) => l !== '↓').reduce((n, l) => n + l.length, 0) +
    node.children.reduce((n, c) => n + countText(c), 0)
  )
}

/** Drops children that ended up with no text (a stray corner); null if a real node is empty. */
function prune(node: MindMapNode): MindMapNode {
  const kids: MindMapNode[] = []
  for (const c of node.children.filter((k) => k.title || k.children.length).map(prune)) {
    const prev = kids[kids.length - 1]
    // A stray corner that only caught the wrapped tail of its neighbour's text.
    const isTail = !c.body.length && !c.children.length && /^\(|[،,]$/.test(c.title)
    if (prev && isTail) prev.body.push(c.title)
    else kids.push(c)
  }
  return { ...node, children: kids }
}

function allHaveTitles(node: MindMapNode): boolean {
  return (node.title.length > 0 || node.children.length > 0) && node.children.every(allHaveTitles)
}

export function parseAsciiTree(text: string): MindMap | null {
  if (!looksLikeAsciiTree(text)) return null
  const rows = text.replace(/\t/g, '    ').split('\n').map((l) => Array.from(l.replace(/\s+$/, '')))

  const root: Lane = { x: 0, lines: [], children: [] }
  const stageLanes: { title: string[]; lane: Lane }[] = []
  let leaves: Lane[] = [root]
  let branched = false
  let wide: string[] = []

  for (const chars of rows) {
    if (chars.length === 0) continue
    const spans = findBranchSpans(chars)
    const textChars = [...chars]
    for (const s of spans) for (let k = s.start; k <= s.end; k++) textChars[k] = ' '

    // 1) Text on this line goes to the lanes as they were above it.
    const segs = segmentsOf(textChars)
    if (branched && spans.length === 0 && segs.length === 1 && leaves.length > 1) {
      // A lone line running across two or more lanes is a footnote or the
      // header of a following row of branches, not part of one column.
      const seg = segs[0]
      const a = laneIndexFor(seg.start, leaves)
      const b = laneIndexFor(seg.end - 1, leaves)
      if (b - a >= 2 || (b > a && seg.end - leaves[b].x > 6)) {
        const t = cleanLine(seg.text)
        if (t && !ARROW_ONLY.test(t)) wide.push(t)
        continue
      }
    }
    if (branched && wide.length && segs.length === 1 && ARROW_ONLY.test(segs[0].text)) continue
    for (const seg of segs) {
      if (!branched) {
        pushLine(root, seg.text)
        continue
      }
      for (const p of placeRun(seg, textChars, leaves)) pushLine(leaves[p.lane], p.text)
    }

    // 2) Branches on this line split a lane into its children.
    for (const s of spans) {
      const drops: number[] = []
      const kids: number[] = []
      for (let k = s.start; k <= s.end; k++) {
        if (DROP_MARKS.has(chars[k])) drops.push(k)
        if (CHILD_MARKS.has(chars[k])) kids.push(k)
      }
      const drop = drops.length ? drops[Math.floor(drops.length / 2)] : Math.round((s.start + s.end) / 2)
      const children: Lane[] = kids.map((x) => ({ x, lines: [], children: [] }))
      if (!branched) {
        root.x = drop
        root.children = children
        leaves = [...children]
        branched = true
        continue
      }
      const covered = leaves.filter((l) => l.x >= s.start - 2 && l.x <= s.end + 2).length
      if (covered >= 2 || wide.length) {
        // A new full-width row of branches under a spanning line.
        const lane: Lane = { x: drop, lines: [], children }
        stageLanes.push({ title: wide, lane })
        wide = []
        leaves = [...children]
        continue
      }
      const parent = leaves.reduce((best, l) => (Math.abs(l.x - drop) < Math.abs(best.x - drop) ? l : best), leaves[0])
      if (parent.children.length) return null
      parent.children = children
      leaves = leaves
        .filter((l) => l !== parent)
        .concat(children)
        .sort((a, b) => a.x - b.x)
    }
  }

  if (!branched) return null
  const tree = prune(toNode(root))
  const stages = stageLanes.map((st) => ({
    title: st.title.join(' '),
    children: prune(toNode(st.lane)).children,
  }))
  if (tree.children.length < 2 || !allHaveTitles(tree)) return null
  if (stages.some((st) => st.children.length < 1 || !st.children.every(allHaveTitles))) return null
  // Sanity: nearly all the visible text must have landed somewhere.
  const sourceText = text.replace(/[\s│┌┐┬┴┼─├└|↓▼]/g, '').length
  const placed =
    countText(tree) +
    stages.reduce((n, st) => n + st.title.length + st.children.reduce((m, c) => m + countText(c), 0), 0) +
    wide.reduce((n, l) => n + l.length, 0)
  if (placed < sourceText * 0.8) return null
  return { kind: 'tree', root: tree, stages, notes: wide }
}
