import { describe, expect, it } from 'vitest'
import { aiPrefix, questionKeywords } from './questionKeywords'

describe('questionKeywords', () => {
  it('keeps the meaningful words of a Persian question', () => {
    expect(questionKeywords('درمان سندرم نفروتیک مقاوم به استروئید در کودکان چیست؟')).toEqual(['درمان', 'سندرم', 'نفروتیک', 'مقاوم', 'استروئید', 'کودکان'])
  })
  it('keeps drug names and acronyms in an English question', () => {
    expect(questionKeywords('What is the dose of rituximab in SRNS?')).toEqual(['dose', 'rituximab', 'SRNS'])
  })
})

describe('aiPrefix', () => {
  it('recognises an explicit request for the AI', () => {
    expect(aiPrefix('AI: درمان SRNS')).toEqual({ forced: true, text: 'درمان SRNS' })
    expect(aiPrefix('هوش مصنوعی: دوز ریتوکسیماب')).toEqual({ forced: true, text: 'دوز ریتوکسیماب' })
    expect(aiPrefix('✨ چرا')).toEqual({ forced: true, text: 'چرا' })
  })
  it('leaves an ordinary question alone', () => {
    expect(aiPrefix('aHUS درمان')).toEqual({ forced: false, text: 'aHUS درمان' })
  })
})
