import { describe, expect, it } from 'vitest'
import { looksLikeArrowOutline, parseArrowOutline } from './arrowOutline'

describe('parseArrowOutline', () => {
  it('turns a "→" outline into ordered steps with sub-items', () => {
    const text = [
      'Water homeostasis (AVP، osmoreceptor، AQP2)',
      '→ Hyponatremia: pathogenesis → diagnosis → SIAD vs CSW',
      '   → hospital-acquired → encephalopathy',
      '→ Hypernatremia:',
      '   Central DI',
      '   Nephrogenic DI',
    ].join('\n')
    const map = parseArrowOutline(text)!
    expect(map.kind).toBe('flow')
    expect(map.root.title).toBe('Water homeostasis (AVP، osmoreceptor، AQP2)')
    expect(map.root.children.map((c) => c.title)).toEqual(['Hyponatremia', 'Hypernatremia'])
    expect(map.root.children[0].body[0]).toBe('pathogenesis → diagnosis → SIAD vs CSW → hospital-acquired → encephalopathy')
    expect(map.root.children[1].children.map((c) => c.title)).toEqual(['Central DI', 'Nephrogenic DI'])
  })

  it('splits a chapter-outline chain into steps, not inside brackets', () => {
    const text = 'تعریف → فازها (A → B) → همودینامیک\n→ التهاب → ترمیم\n→ پیامد'
    const map = parseArrowOutline(text)!
    expect(map.root.title).toBe('')
    expect(map.root.children.map((c) => c.title)).toEqual(['تعریف', 'فازها (A → B)', 'همودینامیک', 'التهاب', 'ترمیم', 'پیامد'])
  })

  it('joins a wrapped line back onto its step', () => {
    const text = 'عنوان\n→ علل (A، B،\n   C، D)\n→ درمان'
    expect(parseArrowOutline(text)!.root.children[0].title).toBe('علل (A، B، C، D)')
  })

  it('leaves formulas and 2-D arrow drawings alone', () => {
    expect(looksLikeArrowOutline('2NH3 + CO2 → urea + H2O')).toBe(false)
    expect(looksLikeArrowOutline('A\n   ↓\n→ B\n→ C')).toBe(false)
  })
})
