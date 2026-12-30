// Turns a chapter's cards into the flip-card / quiz deck of FlashcardsPage.
import type { LibraryCard, McqChoice } from '../types/domain'
import { splitSourceLinks } from './sourceLinks'

export type DeckKind = 'exam' | 'mcq' | 'recall'

export interface FlashItem {
  id: string
  card: LibraryCard
  question: string
  answer: string
  explanation: string | null
  /** Null for recall cards, which can be flipped but not quizzed. */
  choices: McqChoice[] | null
}

/** Flash cards have no room for tappable links: keep the words, drop the `[[#id|…]]` syntax and bold marks. */
function plain(text: string): string {
  return splitSourceLinks(text)
    .map((s) => (s.kind === 'text' ? s.text : s.chip ? '' : s.text))
    .join('')
    .replace(/\*\*?/g, '')
    .trim()
}

function toItem(card: LibraryCard): FlashItem | null {
  if (card.kind === 'mcq') {
    const options = card.options && 'choices' in card.options ? card.options : null
    const correct = options?.choices.find((c) => c.correct)
    if (!options || !correct) return null
    const explanation = options.explanation ? plain(options.explanation) : null
    return { id: card.id, card, question: plain(card.front), answer: plain(correct.text), explanation: explanation || null, choices: options.choices }
  }
  if (card.kind === 'basic' || card.kind === 'cloze' || card.kind === 'table_cell') {
    return { id: card.id, card, question: plain(card.front), answer: plain(card.back), explanation: null, choices: null }
  }
  return null
}

const isExamCard = (card: LibraryCard) => card.kind === 'mcq' && /-flash-\d+$/.test(card.importKey ?? '')

export function buildDecks(cards: LibraryCard[]): Record<DeckKind, FlashItem[]> {
  const items = cards
    .filter((c) => c.status === 'approved')
    .map(toItem)
    .filter((i): i is FlashItem => i !== null)
  const key = (i: FlashItem) => i.card.importKey ?? ''
  return {
    exam: items.filter((i) => isExamCard(i.card)).sort((a, b) => key(a).localeCompare(key(b))),
    mcq: items.filter((i) => i.choices !== null),
    recall: items.filter((i) => i.choices === null),
  }
}
