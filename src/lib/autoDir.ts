// Persian-first direction for text the app doesn't mark up itself.
//
// index.css gives every element `unicode-bidi: plaintext`, which takes a
// paragraph's direction from its FIRST letter — so a Persian sentence that
// starts with an English term («eGFR بیمار پایین آمده است»), very common in
// clinical text, was laid out left-to-right and left-aligned, with its
// Persian clauses scrambled. This module decides by the share of Persian
// letters instead and sets dir="rtl" (right-to-left, right-aligned) on such
// blocks, and on fields while the user types Persian. Elements the app
// already marks with dir are left alone.

const PERSIAN = /[\u0620-\u065F\u066E-\u06EF\u06FA-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g // letters, not digits
const LATIN = /[A-Za-z]/g

/** Share of Persian/Arabic letters among all letters (0..1); null if no letters. */
export function persianShare(text: string): number | null {
  const fa = text.match(PERSIAN)?.length ?? 0
  const en = text.match(LATIN)?.length ?? 0
  return fa + en === 0 ? null : fa / (fa + en)
}

/** RTL when at least 30% of the letters are Persian (English terms are short). */
export function wantsRtl(text: string): boolean {
  const share = persianShare(text)
  return share !== null && share >= 0.3
}

const INLINE = new Set(['B', 'STRONG', 'I', 'EM', 'SPAN', 'A', 'SMALL', 'BDI', 'SUB', 'SUP', 'MARK', 'U', 'S', 'ABBR', 'Q', 'LABEL'])
const SKIP = 'pre, code, kbd, samp, svg, script, style, textarea, input, select, .katex, [contenteditable="true"], [data-no-auto-dir]'
const MARK = 'data-auto-dir'

function target(textNode: Node): HTMLElement | null {
  let el = textNode.parentElement
  if (!el || el.closest(SKIP)) return null
  const first = el
  while (el && INLINE.has(el.tagName) && el.parentElement && el.parentElement !== document.body) el = el.parentElement
  if (!el) return null
  // never flip a flex/grid row (icon + label order): direct it at the text's own element
  const d = getComputedStyle(el).display
  if (/flex|grid/.test(d)) return first !== el ? first : null
  return el
}

function apply(el: HTMLElement) {
  if (el.hasAttribute('dir') && !el.hasAttribute(MARK)) return // the app chose a direction
  const rtl = wantsRtl(el.textContent ?? '')
  if (rtl) {
    if (el.getAttribute('dir') !== 'rtl') {
      el.setAttribute('dir', 'rtl')
      el.setAttribute(MARK, '')
    }
  } else if (el.hasAttribute(MARK)) {
    el.removeAttribute('dir')
    el.removeAttribute(MARK)
  }
}

function scan(root: Node, seen: Set<HTMLElement>) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (/[\u0600-\u06FF]/.test(n.nodeValue ?? '') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP),
  })
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = target(n)
    if (el && !seen.has(el)) {
      seen.add(el)
      apply(el)
    }
  }
}

function fieldDir(e: Event) {
  const f = e.target
  if (!(f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement)) return
  if (f instanceof HTMLInputElement && !['text', 'search', ''].includes(f.type)) return
  if (f.hasAttribute('dir') && !f.hasAttribute(MARK)) return
  const share = persianShare(f.value)
  if (share === null) {
    if (f.hasAttribute(MARK)) {
      f.removeAttribute('dir')
      f.removeAttribute(MARK)
    }
    return
  }
  f.setAttribute('dir', share >= 0.3 ? 'rtl' : 'ltr')
  f.setAttribute(MARK, '')
}

export function startAutoDir(): void {
  if (typeof MutationObserver === 'undefined') return
  let pending = new Set<Node>()
  let scheduled = false
  const flush = () => {
    scheduled = false
    const roots = pending
    pending = new Set()
    const seen = new Set<HTMLElement>()
    roots.forEach((r) => r.isConnected && scan(r, seen))
  }
  const schedule = (n: Node) => {
    pending.add(n)
    if (scheduled) return
    scheduled = true
    const ric = (window as unknown as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
    if (ric) ric(flush, { timeout: 300 })
    else window.setTimeout(flush, 60)
  }
  new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'characterData') {
        const p = r.target.parentElement
        if (p) schedule(p.closest(`[${MARK}]`) ?? p)
      } else r.addedNodes.forEach((n) => (n.nodeType === 1 || n.nodeType === 3) && schedule(n.nodeType === 3 ? (n.parentNode ?? n) : n))
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true })
  schedule(document.body)
  document.addEventListener('input', fieldDir, true)
  document.addEventListener('focusin', fieldDir, true)
}
