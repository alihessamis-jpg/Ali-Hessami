// «ثبت سریع داروها»: turns a dictated or typed line such as
// «Prednisolone 40 mg PO daily, Enalapril 2.5 mg PO BID» into medication rows
// for the physician to review before anything is saved. Deterministic text
// parsing only: it copies the name, dose, route and frequency that were said.
// It never adds, suggests or corrects a dose.

import { isPersianNumberWord, parseSpokenNumber } from './voiceLabs'

export interface QuickMedRow {
  name: string
  /** dose exactly as said, e.g. «40 mg», «2 mg/kg/day» */
  dose: string
  route: string
  freq: string
  /** words that were not a dose, route or frequency (e.g. «for 4 weeks») */
  notes: string
}

const L = '\\p{L}\\p{N}'
const word = (s: string) => new RegExp(`(?<![${L}])(?:${s})(?![${L}])`, 'giu')

function normalize(raw: string): string {
  return raw
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[‌‏‎]/g, ' ')
    .replace(/(\d)\s*٫\s*(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim()
}

/** «پنج و نیم» → «5.5», «صد و بیست و پنج» → «125» (runs of Persian number words become digits). */
function numberWordsToDigits(text: string): string {
  const tokens = text.split(' ')
  const out: string[] = []
  const joiners = new Set(['و', 'نیم', 'دهم', 'صدم', 'ممیز'])
  for (let i = 0; i < tokens.length; ) {
    if (!isPersianNumberWord(tokens[i])) {
      out.push(tokens[i++])
      continue
    }
    let j = i + 1
    while (j < tokens.length && (isPersianNumberWord(tokens[j]) || joiners.has(tokens[j]))) j++
    // don't swallow a trailing «و» that joins the next phrase
    while (j > i + 1 && tokens[j - 1] === 'و') j--
    const value = parseSpokenNumber(tokens.slice(i, j).join(' '))
    if (value == null) {
      out.push(tokens[i++])
      continue
    }
    out.push(String(value))
    i = j
  }
  return out.join(' ')
}

// multi-word phrases → one canonical token (order matters: longer first)
const PHRASES: Array<[RegExp, string]> = [
  [word('میلی ?گرم بر کیلوگرم در روز'), 'mg/kg/day'],
  [word('میلی ?گرم بر کیلوگرم'), 'mg/kg'],
  [word('میلی ?گرم'), 'mg'],
  [word('میکرو ?گرم'), 'mcg'],
  [word('میلی ?لیتر|سی سی'), 'mL'],
  [word('میلی ?اکی ?والان'), 'mEq'],
  [word('گرم'), 'g'],
  [word('واحد'), 'units'],
  [word('قطره'), 'drops'],
  [word('خوراکی'), 'PO'],
  [word('وریدی'), 'IV'],
  [word('عضلانی'), 'IM'],
  [word('زیر ?جلدی'), 'SC'],
  [word('در صورت نیاز|as needed'), 'PRN'],
  [word('یک روز در میان|every other day'), 'QOD'],
  [word('at bedtime|قبل از خواب'), 'QHS'],
  [word('once daily|once a day|روزانه'), 'daily'],
  [word('twice daily|twice a day'), 'BID'],
  [word('three times daily|three times a day'), 'TID'],
  [word('four times daily|four times a day'), 'QID'],
]

const TIMES_PER_DAY: Record<string, string> = { '1': 'daily', '2': 'BID', '3': 'TID', '4': 'QID' }

function canonical(text: string): string {
  let t = text
  for (const [re, rep] of PHRASES) t = t.replace(re, ` ${rep} `)
  t = t
    .replace(/(?<![\p{L}\p{N}])روزی (\d) (?:بار|دفعه)(?![\p{L}\p{N}])/gu, (m, n: string) => ` ${TIMES_PER_DAY[n] ?? m} `)
    .replace(/(?<![\p{L}\p{N}])(\d) (?:بار|دفعه) در روز(?![\p{L}\p{N}])/gu, (m, n: string) => ` ${TIMES_PER_DAY[n] ?? m} `)
    .replace(/(?<![\p{L}\p{N}])هر (\d+) ساعت(?![\p{L}\p{N}])/gu, ' q$1h ')
    .replace(/\bevery (\d+) ?(?:h|hr|hrs|hours?)\b/gi, ' q$1h ')
    .replace(/\bq ?(\d+) ?(?:h|hr|hrs|hours?)\b/gi, ' q$1h ')
    // «40mg» → «40 mg» (but not q8h)
    .replace(/(?<![qQ\d.])(\d+(?:\.\d+)?)(?=[a-zA-Zµ%])/g, '$1 ')
  return t.replace(/\s+/g, ' ').trim()
}

const ROUTES: Record<string, string> = {
  po: 'PO', iv: 'IV', im: 'IM', sc: 'SC', sq: 'SC', subcut: 'SC', sl: 'SL', pr: 'PR', ng: 'NG', inh: 'INH', inhaled: 'INH', neb: 'NEB', nebulized: 'NEB', topical: 'topical', ivp: 'IV', ivpb: 'IV',
}
const FREQS: Record<string, string> = {
  daily: 'daily', qd: 'daily', od: 'daily', bid: 'BID', tid: 'TID', qid: 'QID', qod: 'QOD', qhs: 'QHS', hs: 'QHS', prn: 'PRN', stat: 'STAT', weekly: 'weekly', once: 'once', qam: 'QAM', qpm: 'QPM',
}
const UNITS: Record<string, string> = {
  mg: 'mg', mcg: 'mcg', µg: 'mcg', ug: 'mcg', g: 'g', gr: 'g', ng: 'ng', ml: 'mL', cc: 'mL', l: 'L', iu: 'IU', unit: 'units', units: 'units', u: 'units',
  meq: 'mEq', mmol: 'mmol', drop: 'drops', drops: 'drops', gtt: 'drops', puff: 'puffs', puffs: 'puffs', tab: 'tab', tabs: 'tab', cap: 'cap', caps: 'cap', '%': '%',
  'mg/kg': 'mg/kg', 'mg/kg/day': 'mg/kg/day', 'mg/kg/dose': 'mg/kg/dose', 'mcg/kg': 'mcg/kg', 'mcg/kg/min': 'mcg/kg/min', 'mg/m2': 'mg/m2', 'meq/kg': 'mEq/kg', 'ml/kg': 'mL/kg', 'units/kg': 'units/kg', 'u/kg': 'units/kg',
}

const isNum = (t: string) => /^\d+(?:\.\d+)?$/.test(t)
const freqOf = (t: string) => FREQS[t.toLowerCase()] ?? (/^q\d+h$/i.test(t) ? t.toLowerCase() : null)
const routeOf = (t: string) => ROUTES[t.toLowerCase()] ?? null
// «ng» is a route (nasogastric) unless right after a number
const unitOf = (t: string | undefined) => (t ? (UNITS[t.toLowerCase()] ?? null) : null)
const isClinical = (t: string) => isNum(t) || !!freqOf(t) || !!routeOf(t)

function parseOne(tokens: string[]): QuickMedRow[] {
  const rows: QuickMedRow[] = []
  let i = 0
  while (i < tokens.length) {
    const name: string[] = []
    while (i < tokens.length && !isClinical(tokens[i])) name.push(tokens[i++])
    const row: QuickMedRow = { name: name.join(' '), dose: '', route: '', freq: '', notes: '' }
    const notes: string[] = []
    const freqs: string[] = []
    while (i < tokens.length) {
      const t = tokens[i]
      if (isNum(t)) {
        const unit = unitOf(tokens[i + 1])
        if (!row.dose && (unit || !freqOf(tokens[i + 1] ?? ''))) {
          row.dose = unit ? `${t} ${unit}` : t
          i += unit ? 2 : 1
          continue
        }
        // a second dose with a unit after this one already has a dose: a new medication starts before it
        if (row.dose && unit && notes.length > 0) {
          // the words just before it are the next medication's name
          const nextName = notes.splice(notes.length - trailingNameLength(notes)).join(' ')
          rows.push(finish(row, freqs, notes))
          return rows.concat(parseOne([...nextName.split(' ').filter(Boolean), ...tokens.slice(i)]))
        }
        notes.push(t)
        i++
        continue
      }
      const f = freqOf(t)
      if (f) {
        if (!freqs.includes(f)) freqs.push(f)
        i++
        continue
      }
      const r = routeOf(t)
      if (r && !row.route) {
        row.route = r
        i++
        continue
      }
      notes.push(t)
      i++
    }
    rows.push(finish(row, freqs, notes))
  }
  return rows
}

// words at the end of the notes that look like a drug name (not «for», «x», «days» …)
const NOT_NAME = new Set(['for', 'x', 'days', 'day', 'weeks', 'week', 'months', 'then', 'and', 'with', 'روز', 'هفته', 'ماه', 'به', 'مدت', 'تا', 'و'])
function trailingNameLength(notes: string[]): number {
  let n = 0
  for (let k = notes.length - 1; k >= 0 && !NOT_NAME.has(notes[k].toLowerCase()) && !isNum(notes[k]); k--) n++
  return n
}

function finish(row: QuickMedRow, freqs: string[], notes: string[]): QuickMedRow {
  return { ...row, freq: freqs.join(' '), notes: notes.join(' ') }
}

/** Split a dictated / typed list into medication rows (one per drug said). */
export function parseQuickMeds(raw: string): QuickMedRow[] {
  const segments = normalize(raw)
    .split(/\n|[,،;؛]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const rows: QuickMedRow[] = []
  for (const seg of segments) {
    const tokens = canonical(numberWordsToDigits(seg)).split(' ').filter(Boolean)
    if (tokens.length) rows.push(...parseOne(tokens))
  }
  return rows.filter((r) => r.name || r.dose || r.route || r.freq)
}
