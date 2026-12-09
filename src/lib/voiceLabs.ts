// «ثبت آزمایش با صدا»: turns a dictated (or typed / pasted) line such as
// «کراتینین ۱.۲ پتاسیم پنج و نیم سدیم صد و سی و هشت» into lab rows for the
// physician to review before anything is saved. Deterministic: a fixed alias
// list (test names exactly as in labPresets) and Persian number words — no
// AI, no guessed units or ranges. A test with no number after it comes back
// with value null so the review table asks for it.

import { LAB_CATEGORY_TESTS } from './labPresets'

/** Spoken / written names → the app's test name. Longest match wins. */
export const LAB_ALIASES: Record<string, string[]> = {
  Creatinine: ['creatinine', 'creat', 'cr', 'کراتینین', 'کراتنین', 'کرآتینین', 'کراتی نین'],
  BUN: ['bun', 'بی یو ان', 'بی یوان', 'بی‌یو‌ان'],
  'Cystatin C': ['cystatin c', 'cystatin', 'سیستاتین سی', 'سیستاتین'],
  Sodium: ['sodium', 'na', 'سدیم'],
  Potassium: ['potassium', 'k', 'پتاسیم'],
  Chloride: ['chloride', 'cl', 'کلر', 'کلراید'],
  Bicarbonate: ['bicarbonate', 'bicarb', 'hco3', 'بیکربنات', 'بی کربنات'],
  'Ionized Calcium': ['ionized calcium', 'ica', 'کلسیم یونیزه', 'کلسیم یونیزه شده'],
  Calcium: ['calcium', 'ca', 'کلسیم'],
  Phosphorus: ['phosphorus', 'phosphate', 'phos', 'فسفر', 'فسفات'],
  Magnesium: ['magnesium', 'منیزیم', 'منیزیوم'],
  Albumin: ['albumin', 'alb', 'آلبومین', 'البومین'],
  'Total Protein': ['total protein', 'پروتئین توتال', 'پروتئین تام'],
  Hemoglobin: ['hemoglobin', 'haemoglobin', 'hgb', 'hb', 'هموگلوبین'],
  Hematocrit: ['hematocrit', 'hct', 'هماتوکریت'],
  WBC: ['wbc', 'white blood cell', 'گلبول سفید', 'دبلیو بی سی'],
  Platelets: ['platelets', 'platelet', 'plt', 'پلاکت'],
  ESR: ['esr', 'ای اس آر'],
  CRP: ['crp', 'سی آر پی', 'سی ار پی'],
  INR: ['inr', 'آی ان آر', 'ای ان آر'],
  PTH: ['pth', 'پی تی اچ', 'پاراتورمون'],
  'Alkaline Phosphatase': ['alkaline phosphatase', 'alk phos', 'alp', 'آلکالن فسفاتاز', 'الکالن فسفاتاز'],
  'Uric Acid': ['uric acid', 'اسید اوریک', 'اوریک اسید'],
  LDH: ['ldh', 'ال دی اچ'],
  ALT: ['alt', 'sgpt'],
  AST: ['ast', 'sgot'],
  Ferritin: ['ferritin', 'فریتین'],
  'Total Cholesterol': ['cholesterol', 'کلسترول'],
  Triglycerides: ['triglycerides', 'triglyceride', 'tg', 'تری گلیسیرید', 'تری گلیسرید'],
  Lactate: ['lactate', 'لاکتات'],
  'Tacrolimus (FK506) Level': ['tacrolimus', 'fk506', 'fk', 'تاکرولیموس', 'سطح تاکرولیموس'],
  'Cyclosporine Level': ['cyclosporine', 'سیکلوسپورین'],
  'Urine Creatinine': ['urine creatinine', 'کراتینین ادرار'],
  'Urine Sodium': ['urine sodium', 'سدیم ادرار'],
  'Urine Potassium': ['urine potassium', 'پتاسیم ادرار'],
  'Urine Calcium': ['urine calcium', 'کلسیم ادرار'],
  'Urine Protein/Creatinine Ratio': ['upcr', 'protein creatinine ratio', 'نسبت پروتئین به کراتینین'],
}

const CATEGORY_OF = new Map<string, string>()
for (const [cat, tests] of Object.entries(LAB_CATEGORY_TESTS)) for (const t of tests) CATEGORY_OF.set(t, cat)

export function labCategory(test: string): string | null {
  return CATEGORY_OF.get(test) ?? null
}

// ------------------------------------------------------------------ normalize
export function normalizeLabText(raw: string): string {
  return (
    raw
      .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
      .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[‌‏‎]/g, ' ')
      .toLowerCase()
      // decimal separators between digits: ٫ / , → .
      .replace(/(\d)\s*[٫/,]\s*(\d)/g, '$1.$2')
      .replace(/[:=،؛;|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

// ------------------------------------------------------------------ numbers
const ONES: Record<string, number> = {
  صفر: 0, یک: 1, یه: 1, دو: 2, سه: 3, چهار: 4, پنج: 5, شش: 6, شیش: 6, هفت: 7, هشت: 8, نه: 9,
  ده: 10, یازده: 11, دوازده: 12, سیزده: 13, چهارده: 14, پانزده: 15, پونزده: 15, شانزده: 16, شونزده: 16,
  هفده: 17, هیفده: 17, هجده: 18, هیجده: 18, نوزده: 19,
  بیست: 20, سی: 30, چهل: 40, پنجاه: 50, شصت: 60, هفتاد: 70, هشتاد: 80, نود: 90,
  صد: 100, یکصد: 100, دویست: 200, سیصد: 300, چهارصد: 400, پانصد: 500, پونصد: 500, ششصد: 600, هفتصد: 700, هشتصد: 800, نهصد: 900,
}

/** True for a Persian number word («پنج», «صد», «هزار»). */
export function isPersianNumberWord(t: string): boolean {
  return t in ONES || t === 'هزار'
}

/** Integer from Persian number words starting at tokens[i] («صد و سی و هشت», «دو هزار»). */
function wordsInt(tokens: string[], i: number, stopBeforeFraction = true): { value: number; next: number } | null {
  if (!(tokens[i] in ONES) && tokens[i] !== 'هزار') return null
  let total = 0
  let cur = 0
  let j = i
  let any = false
  let last = Infinity // parts of one Persian number always get smaller: «صد و سی و هشت»
  while (j < tokens.length) {
    const t = tokens[j]
    if (t in ONES) {
      cur += ONES[t]
      last = ONES[t]
      any = true
      j++
    } else if (t === 'هزار') {
      total += (cur || 1) * 1000
      cur = 0
      last = 1000
      any = true
      j++
    } else break
    // «و» joins parts of one number only when a smaller number word follows
    const nx = tokens[j + 1]
    if (tokens[j] === 'و' && nx !== undefined && ((nx in ONES && ONES[nx] < last) || (nx === 'هزار' && last < 1000))) {
      // … but «و X دهم/صدم» is a fraction, handled by the caller
      if (stopBeforeFraction && (tokens[j + 2] === 'دهم' || tokens[j + 2] === 'صدم')) break
      j++
    } else if (tokens[j] !== 'هزار') break
  }
  return any ? { value: total + cur, next: j } : null
}

/** The first number in a segment: digits («5.5», «-2») or Persian words («پنج و نیم», «یک و دو دهم», «دو ممیز سه»). */
export function parseSpokenNumber(segment: string): number | null {
  const s = segment.trim()
  const digits = s.match(/(^|[^\d.])(-?\d+(?:\.\d+)?)/)
  const tokens = s.split(' ').filter(Boolean)
  // words come first in the segment? (e.g. «پنج و نیم» before any digit)
  const firstWord = tokens.findIndex((t) => t in ONES || t === 'هزار' || t === 'منفی')
  const digitIdx = digits ? s.indexOf(digits[2]) : -1
  const wordIdx = firstWord >= 0 ? s.indexOf(tokens[firstWord]) : -1
  if (digits && (wordIdx < 0 || digitIdx <= wordIdx)) return Number(digits[2])
  if (firstWord < 0) return null

  let i = firstWord
  let sign = 1
  if (tokens[i] === 'منفی') {
    sign = -1
    i++
  }
  const int = wordsInt(tokens, i)
  if (!int) return null
  let value = int.value
  const j = int.next
  if (tokens[j] === 'و' && tokens[j + 1] === 'نیم') value += 0.5
  else if (tokens[j] === 'و') {
    const frac = wordsInt(tokens, j + 1, false)
    const unit = frac ? tokens[frac.next] : undefined
    if (frac && unit === 'دهم') value += frac.value / 10
    else if (frac && unit === 'صدم') value += frac.value / 100
  } else if (tokens[j] === 'ممیز') {
    // «دو ممیز سه» = 2.3 ; «یک ممیز بیست و پنج» = 1.25 ; «صفر ممیز صفر هشت» = 0.08
    let k = j + 1
    let dec = ''
    while (k < tokens.length && tokens[k] === 'صفر') {
      dec += '0'
      k++
    }
    const d = wordsInt(tokens, k)
    if (d) dec += String(d.value)
    if (dec) value = Number(`${value}.${dec}`)
  }
  return sign * Math.round(value * 1000) / 1000
}

// ------------------------------------------------------------------ parse
export interface VoiceLabRow {
  test: string
  category: string | null
  value: number | null
  /** the words this row came from, for the review table */
  source: string
}

interface Hit {
  test: string
  start: number
  end: number
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function findHits(text: string): Hit[] {
  const hits: Hit[] = []
  for (const [test, aliases] of Object.entries(LAB_ALIASES)) {
    for (const a of aliases) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(normalizeLabText(a))}(?![\\p{L}\\p{N}])`, 'gu')
      for (const m of text.matchAll(re)) hits.push({ test, start: m.index!, end: m.index! + m[0].length })
    }
  }
  // earliest first; at the same place the longest alias wins; no overlaps
  hits.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start))
  const out: Hit[] = []
  for (const h of hits) if (!out.length || h.start >= out[out.length - 1].end) out.push(h)
  return out
}

export function parseVoiceLabs(raw: string): { rows: VoiceLabRow[]; text: string } {
  const text = normalizeLabText(raw)
  const hits = findHits(text)
  const rows = hits.map((h, i) => {
    const segment = text.slice(h.end, hits[i + 1]?.start ?? text.length)
    return { test: h.test, category: labCategory(h.test), value: parseSpokenNumber(segment), source: text.slice(h.start, hits[i + 1]?.start ?? text.length).trim() }
  })
  return { rows, text }
}
