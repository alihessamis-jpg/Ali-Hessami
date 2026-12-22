import { describe, expect, it } from 'vitest'
import { translateQuery } from './searchSynonyms'

describe('translateQuery', () => {
  it('turns Persian disease names into the English terms the notes keep', () => {
    expect(translateQuery('درمان سندرم نفروتیک مقاوم به استروئید')).toBe('درمان nephrotic syndrome steroid-resistant')
  })
  it('turns an English term into Persian when there is nothing to translate the other way', () => {
    expect(translateQuery('hyponatremia treatment')).toBe('هیپوناترمی treatment')
  })
  it('returns null when it knows no term', () => {
    expect(translateQuery('C3NeF')).toBeNull()
  })
})
