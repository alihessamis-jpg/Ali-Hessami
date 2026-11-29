// Flashcards from an assistant answer — provider-neutral prompt, schema and
// validation. Validation is unchanged from the original: every card needs a
// non-empty front/back and a source_id that is one of the answer's own
// chapter sources; anything else is dropped.

import type { Source } from './tools.ts'

export const FLASHCARD_SCHEMA = {
  type: 'object',
  required: ['cards'],
  properties: {
    cards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['front', 'back', 'source_id'],
        properties: { front: { type: 'string' }, back: { type: 'string' }, source_id: { type: 'string' } },
      },
    },
  },
}

export function flashcardPrompt(answer: string, sources: Source[]): string {
  const srcText = sources.map((s) => `[${s.id}] ${s.label} — ${s.heading}\n${s.text}`).join('\n\n---\n\n')
  return `Make 3–6 board-style flashcards (Persian, medical terms in English) from this assistant answer. Every card must be fully supported by ONE of the sources below; set source_id to that source's id. No facts from outside the sources.\n\nANSWER:\n${answer}\n\nSOURCES:\n${srcText}`
}

export interface RawCard {
  front: string
  back: string
  source_id: string
}

/** Parses model output; null when it isn't the expected JSON shape (router then tries the next provider). */
export function parseFlashcards(text: string): RawCard[] | null {
  let j: unknown
  try {
    j = JSON.parse(text)
  } catch {
    return null
  }
  const cards = (j as { cards?: unknown })?.cards
  if (!Array.isArray(cards)) return null
  return cards.filter((c): c is RawCard => !!c && typeof c === 'object').map((c) => ({ front: String(c.front ?? ''), back: String(c.back ?? ''), source_id: String(c.source_id ?? '') }))
}

/** library_cards rows for the cards that cite one of the answer's chapter sources. */
export function flashcardRows(cards: RawCard[], sources: Source[], ownerId: string) {
  const byId = new Map(sources.map((s) => [s.id, s]))
  return cards
    .filter((c) => c.front?.trim() && c.back?.trim() && byId.has(c.source_id))
    .map((c) => {
      const s = byId.get(c.source_id)!
      return {
        owner_id: ownerId,
        chapter_id: s.chapterId,
        kind: 'basic',
        front: c.front.trim(),
        back: c.back.trim(),
        status: 'suggested', // goes through the existing approve/reject review
        source: 'assistant',
        source_text: `${s.label} — ${s.heading}`,
      }
    })
}
