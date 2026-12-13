import { describe, expect, it } from 'vitest'
import { tokenizeBidi } from './bidiText'

describe('tokenizeBidi — ion charges', () => {
  it('keeps a superscript charge inside its term', () => {
    const t = tokenizeBidi('ترشح K⁺/H⁺ و بازجذب HCO₃⁻')
    expect(t.filter((x) => x.isolate).map((x) => x.text)).toEqual(['K⁺/H⁺', 'HCO₃⁻'])
  })
  it('keeps Ca²⁺ whole', () => {
    expect(tokenizeBidi('جذب Ca²⁺ از راه').find((x) => x.isolate)?.text).toBe('Ca²⁺')
  })
})
