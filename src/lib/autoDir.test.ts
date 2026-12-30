import { describe, expect, it } from 'vitest'
import { persianShare, wantsRtl } from './autoDir'

describe('autoDir', () => {
  it('Persian sentence that starts with an English term is RTL', () => {
    expect(wantsRtl('eGFR بیمار در یک هفته پایین آمده است')).toBe(true)
    expect(wantsRtl('PTH بالا با کلسیم پایین')).toBe(true)
  })
  it('English text with a Persian word stays LTR', () => {
    expect(wantsRtl('Peritoneal Dialysis and Kt/V targets in children — فصل')).toBe(false)
  })
  it('numbers only: no decision', () => {
    expect(persianShare('12 / 20')).toBeNull()
    expect(wantsRtl('۱۲ / ۲۰')).toBe(false)
  })
})
