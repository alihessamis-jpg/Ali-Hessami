// The admission date (patients.doa) is typed in the Assessment tab as a
// Shamsi date ("1405-09-15") and stored in a `date` column as-is, so the
// database holds it as the Gregorian year 1405. Older or wizard-entered
// values can be real Gregorian dates. Every reader goes through this helper,
// which tells the two apart by the year and always returns a real
// Gregorian ISO date (or null).

import { toGregorian, toJalaali } from 'jalaali-js'

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹'
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩'

function latinDigits(s: string): string {
  return s.replace(/[۰-۹٠-٩]/g, (ch) => {
    const p = PERSIAN_DIGITS.indexOf(ch)
    return String(p >= 0 ? p : ARABIC_DIGITS.indexOf(ch))
  })
}

const pad = (n: number) => String(n).padStart(2, '0')

/** A stored admission date (Shamsi or Gregorian, "-" or "/") as a Gregorian YYYY-MM-DD, or null. */
export function admissionIso(doa: string | null | undefined): string | null {
  if (!doa) return null
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(latinDigits(doa.trim()))
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  if (y < 1700) {
    // Shamsi
    if (d > 31 || (mo > 6 && d > 30)) return null
    const g = toGregorian(y, mo, d)
    return `${g.gy}-${pad(g.gm)}-${pad(g.gd)}`
  }
  return `${y}-${pad(mo)}-${pad(d)}`
}

/** Today as the Shamsi "YYYY-MM-DD" text the Assessment tab uses for DOA. */
export function shamsiDoa(date: Date = new Date()): string {
  const j = toJalaali(date)
  return `${j.jy}-${pad(j.jm)}-${pad(j.jd)}`
}

/** A Gregorian ISO date (from a date picker) as Shamsi DOA text. */
export function shamsiDoaOfIso(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  const j = toJalaali(y, m, d)
  return `${j.jy}-${pad(j.jm)}-${pad(j.jd)}`
}

/**
 * Any stored date (DOB, DOA, measurement date) as a Gregorian ISO date:
 * Shamsi "1399-04-22" is converted, Gregorian passes through. Falls back to
 * the text as given when it isn't a YYYY-MM-DD date.
 */
export function toGregorianIso(date: string): string {
  return admissionIso(date) ?? date
}
