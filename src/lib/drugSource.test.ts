import { describe, expect, it } from 'vitest'
import { drugSourceShort } from './drugSource'

describe('drugSourceShort', () => {
  it('labels each drug entry by its own source', () => {
    expect(drugSourceShort({ sourceKey: 'hl23:cefepime', source: 'The Harriet Lane Handbook', sourcePages: 'p. 780' })).toBe('Harriet Lane 23e · p. 780')
    expect(drugSourceShort({ sourceKey: 'utd:hydroxyurea', source: 'UpToDate — Hydroxyurea', sourcePages: 'PDF p. 1–45' })).toBe('UpToDate · Pediatric drug information')
    expect(drugSourceShort({ sourceKey: null, source: null, sourcePages: null })).toBe('Nephron')
  })
})
