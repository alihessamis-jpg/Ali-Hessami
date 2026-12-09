import { describe, expect, it } from 'vitest'
import { COMMON_LAB_TESTS } from './labPresets'
import { LAB_ALIASES, labCategory, normalizeLabText, parseSpokenNumber, parseVoiceLabs } from './voiceLabs'

const pairs = (s: string) => parseVoiceLabs(s).rows.map((r) => [r.test, r.value])

describe('aliases', () => {
  it('only name tests that exist in the lab presets', () => {
    for (const t of Object.keys(LAB_ALIASES)) expect(COMMON_LAB_TESTS).toContain(t)
  })
  it('know the category of a test', () => {
    expect(labCategory('Potassium')).toBe('Electrolytes')
    expect(labCategory('Creatinine')).toBe('Renal function')
  })
})

describe('normalizeLabText', () => {
  it('converts Persian digits and decimal separators', () => {
    expect(normalizeLabText('کراتینین ۱٫۲')).toBe('کراتینین 1.2')
    expect(normalizeLabText('K: 5/5')).toBe('k 5.5')
    expect(normalizeLabText('Hb=10,4')).toBe('hb 10.4')
  })
})

describe('parseSpokenNumber', () => {
  it('reads digits', () => {
    expect(parseSpokenNumber(' 1.2 ')).toBe(1.2)
    expect(parseSpokenNumber('138 mEq')).toBe(138)
    expect(parseSpokenNumber('-3')).toBe(-3)
  })
  it('reads Persian number words', () => {
    expect(parseSpokenNumber('پنج و نیم')).toBe(5.5)
    expect(parseSpokenNumber('یک و دو دهم')).toBe(1.2)
    expect(parseSpokenNumber('صد و سی و هشت')).toBe(138)
    expect(parseSpokenNumber('دو ممیز سه')).toBe(2.3)
    expect(parseSpokenNumber('صفر ممیز هشت')).toBe(0.8)
    expect(parseSpokenNumber('یک ممیز بیست و پنج')).toBe(1.25)
    expect(parseSpokenNumber('صفر ممیز صفر هشت')).toBe(0.08)
    expect(parseSpokenNumber('سه و بیست و پنج صدم')).toBe(3.25)
    expect(parseSpokenNumber('دویست و پنجاه هزار')).toBe(250000)
    expect(parseSpokenNumber('منفی چهار')).toBe(-4)
    expect(parseSpokenNumber('ده')).toBe(10)
    expect(parseSpokenNumber('ده و پنج دهم')).toBe(10.5)
    expect(parseSpokenNumber('صد و پنج')).toBe(105)
    expect(parseSpokenNumber('هزار و دویست')).toBe(1200)
  })
  it('returns null when there is no number', () => {
    expect(parseSpokenNumber('نرمال')).toBeNull()
    expect(parseSpokenNumber('')).toBeNull()
  })
})

describe('parseVoiceLabs', () => {
  it('reads a dictated Persian line', () => {
    expect(pairs('کراتینین یک و دو دهم، پتاسیم پنج و نیم، سدیم صد و سی و هشت')).toEqual([
      ['Creatinine', 1.2],
      ['Potassium', 5.5],
      ['Sodium', 138],
    ])
  })
  it('reads speech-to-text output with Persian digits and English names', () => {
    expect(pairs('Cr ۰٫۸ K ۴٫۱ Na 140 Hb 10.2 PLT 250000')).toEqual([
      ['Creatinine', 0.8],
      ['Potassium', 4.1],
      ['Sodium', 140],
      ['Hemoglobin', 10.2],
      ['Platelets', 250000],
    ])
  })
  it('prefers the longer name (ionized / urine) over the shorter one', () => {
    expect(pairs('کلسیم یونیزه ۱.۱ کلسیم ۹.۲ کراتینین ادرار ۴۵')).toEqual([
      ['Ionized Calcium', 1.1],
      ['Calcium', 9.2],
      ['Urine Creatinine', 45],
    ])
  })
  it('keeps a test with no number as null for the review table', () => {
    expect(pairs('آلبومین نرمال فسفر ۵')).toEqual([
      ['Albumin', null],
      ['Phosphorus', 5],
    ])
  })
  it('does not take a letter inside a word for a test (k in «kg», na in «normal»)', () => {
    expect(pairs('weight 12 kg normal')).toEqual([])
  })
  it('finds nothing in unrelated text', () => {
    expect(parseVoiceLabs('بیمار امروز حالش بهتر است').rows).toEqual([])
  })
})
