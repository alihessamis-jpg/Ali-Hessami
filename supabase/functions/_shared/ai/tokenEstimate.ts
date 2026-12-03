// Rough, deliberately pessimistic token count, used before a request is sent
// (no tokenizer in the edge runtime). English text runs ~4 characters per
// token; Persian/Arabic script and JSON punctuation tokenize far worse, so
// non-ASCII characters count ~1 token per 2 characters.

export function estimateTokens(...texts: (string | null | undefined)[]): number {
  let ascii = 0
  let other = 0
  for (const t of texts) {
    if (!t) continue
    for (let i = 0; i < t.length; i++) {
      if (t.charCodeAt(i) < 128) ascii++
      else other++
    }
  }
  return Math.ceil((ascii / 3.3 + other / 2) * 1.05) + 8 // + message framing
}
