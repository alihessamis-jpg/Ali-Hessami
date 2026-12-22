// The meaningful words of a typed question — the same rule as the SQL
// ai_keywords() in source_search_migration.sql, used where the browser
// searches by single words (drug names).

const STOP = new Set(
  [
    'و در به از که را با برای این آن یک تا بر هم یا اما پس اگر چون نیز ها های',
    'است هست بود شود شده می شد کرد کند کنند کنیم کنم دارد دارند داشت باشد باید نمی بی',
    'چیست چی چه چرا چطور چگونه کدام کدوم کی کجا چند چقدر آیا چیه',
    'لطفا لطفاً توضیح بده بگو بنویس درباره مورد موارد دربارهٔ مثل مانند بین روی زیر بالا',
    'هر همه بیشتر کمتر خیلی نوع انواع کدامند هستند میشه میشود',
    'the a an of in on for to and or is are was were be what which how why when who does do did with by at from as',
    'about into than that this these those it its can should vs versus please explain tell me',
  ]
    .join(' ')
    .split(/\s+/),
)

export function questionKeywords(q: string): string[] {
  const norm = q
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/\u200c/g, ' ')
    .replace(/[؟?!.,،؛;:()«»"'[\]{}…]+/g, ' ')
  const seen = new Set<string>()
  const out: string[] = []
  for (const w of norm.split(/\s+/)) {
    if (!w) continue
    const k = w.toLowerCase()
    if (STOP.has(k) || seen.has(k)) continue
    if (w.length < 2 && !/^\d+$/.test(w)) continue
    seen.add(k)
    out.push(w)
  }
  return out
}

/** "AI: …", "@ai …", "هوش: …", "✨ …" at the start of a message asks the AI on purpose. */
export function aiPrefix(text: string): { forced: boolean; text: string } {
  const m = /^\s*(?:@?ai|AI|هوش(?:\s*مصنوعی)?|✨)\s*[:：،,-]?\s+/i.exec(text)
  return m ? { forced: true, text: text.slice(m[0].length).trim() } : { forced: false, text: text.trim() }
}
