import { describe, expect, it } from 'vitest'
import type { LibraryCard } from '../types/domain'
import { buildDecks } from './flashDeck'

function card(over: Partial<LibraryCard>): LibraryCard {
  return { id: 'x', chapterId: 'c', kind: 'mcq', front: 'سؤال', back: '', status: 'approved', tags: [], highYield: false, createdAt: '', ...over } as LibraryCard
}
const options = {
  choices: [
    { label: 'الف', text: 'نه', correct: false },
    { label: 'ب', text: '**بله**', correct: true },
  ],
  explanation: 'چون [[#ch1-s1|متن کتاب]] می‌گوید.',
}

describe('buildDecks', () => {
  it('uses the correct choice as the answer and strips markup', () => {
    const { mcq } = buildDecks([card({ options })])
    expect(mcq[0].answer).toBe('بله')
    expect(mcq[0].explanation).toBe('چون متن کتاب می‌گوید.')
  })

  it('splits exam, all-question and recall decks, in exam order', () => {
    const decks = buildDecks([
      card({ id: 'b', options, importKey: 'ch23-flash-02' }),
      card({ id: 'a', options, importKey: 'ch23-flash-01' }),
      card({ id: 'q', options, importKey: 'ch23-q1' }),
      card({ id: 'z', kind: 'cloze', front: 'الف _____', back: 'ب' }),
    ])
    expect(decks.exam.map((i) => i.id)).toEqual(['a', 'b'])
    expect(decks.mcq).toHaveLength(3)
    expect(decks.recall.map((i) => i.id)).toEqual(['z'])
  })

  it('skips suggested cards and questions without a known answer', () => {
    const decks = buildDecks([
      card({ options, status: 'suggested' }),
      card({ options: { choices: [{ label: 'الف', text: 'نه', correct: false }] } }),
    ])
    expect(decks.mcq).toHaveLength(0)
  })
})
