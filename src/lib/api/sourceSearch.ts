// «جستجو در منابع»: answers a typed question from Nephron's own sources only
// (book and guideline passages, drug monographs, flashcards, question bank) —
// no AI call, so no waiting and no rate limits. The AI is asked only when the
// user taps «از AI بپرس» or writes "AI:" before the question.
import { supabase } from '../supabaseClient'
import { questionKeywords } from '../questionKeywords'
import { searchCards, searchLibrary, searchQuestions, type CardHit, type LibraryHit, type QuestionHit } from './search'

export interface DrugHit {
  id: string
  medication: string
  source: string | null
  sourceKey: string | null
  indication: string | null
}

export interface SourceResults {
  library: LibraryHit[]
  drugs: DrugHit[]
  cards: CardHit[]
  questions: QuestionHit[]
}

export const EMPTY_SOURCES: SourceResults = { library: [], drugs: [], cards: [], questions: [] }

export function sourceCount(r: SourceResults): number {
  return r.library.length + r.drugs.length + r.cards.length + r.questions.length
}

/** Drugs named in the question (each keyword looked up by name / trade name / class). */
export async function searchDrugsInQuestion(q: string, k = 4): Promise<DrugHit[]> {
  const words = questionKeywords(q).filter((w) => w.length >= 3).slice(0, 6)
  if (!words.length) return []
  const lists = await Promise.all(
    words.map(async (w) => {
      const { data, error } = await supabase.rpc('search_drugs', { q: w, k: 3 })
      if (error) return []
      // only real name hits: the keyword is (part of) the drug or trade name
      return ((data ?? []) as Array<Record<string, unknown>>).filter((d) => {
        const name = `${d.medication ?? ''} ${d.trade_names ?? ''}`.toLowerCase()
        return name.includes(w.toLowerCase())
      })
    }),
  )
  const seen = new Set<string>()
  const out: DrugHit[] = []
  for (const d of lists.flat()) {
    const id = String(d.id)
    if (seen.has(id)) continue
    seen.add(id)
    out.push({
      id,
      medication: String(d.medication ?? ''),
      source: (d.source as string | null) ?? null,
      sourceKey: (d.source_key as string | null) ?? null,
      indication: (d.indication as string | null) ?? null,
    })
  }
  return out.slice(0, k)
}

export async function searchSources(q: string, opts: { chapterId?: string | null } = {}): Promise<SourceResults> {
  const settle = <T,>(p: Promise<T[]>) =>
    p.catch((e) => {
      console.warn('source search group failed', e)
      return [] as T[]
    })
  const [inChapter, library, drugs, cards, questions] = await Promise.all([
    opts.chapterId ? settle(searchLibrary(q, { chapterId: opts.chapterId, k: 3 })) : Promise.resolve([] as LibraryHit[]),
    settle(searchLibrary(q, { k: 7 })),
    settle(searchDrugsInQuestion(q)),
    settle(searchCards(q, 4)),
    settle(searchQuestions(q, 3)),
  ])
  // passages from the attached chapter first, then the rest of the library
  const seen = new Set(inChapter.map((h) => h.chunkId))
  const lib = [...inChapter, ...library.filter((h) => !seen.has(h.chunkId))].slice(0, 8)
  return { library: lib, drugs, cards, questions }
}
