// Voice input: the browser records a short WAV clip; Gemini transcribes it.
// Audio is never stored or logged. Deliberately Gemini-only (the text-only
// providers can't take audio) — moved unchanged from index.ts.

import type { FetchLike } from './providerTypes.ts'
import { GEMINI_BASE, noteGeminiSuccess, type GeminiPart } from './providers/gemini.ts'

export const MAX_AUDIO_B64 = 6_000_000 // ≈ 4.5 MB WAV ≈ 2+ min at 16 kHz mono
const AUDIO_TYPES = new Set(['audio/wav', 'audio/mp3', 'audio/mpeg', 'audio/aac', 'audio/ogg', 'audio/flac'])
const RETRYABLE = new Set([429, 500, 502, 503, 504])
const TRANSCRIBE_PROMPT =
  'Transcribe this audio exactly. The speaker is a pediatric nephrologist speaking Persian mixed with English medical terms. ' +
  'Write Persian words in Persian script and English medical terms, drug names, lab names and units in Latin script ' +
  '(e.g. prednisolone, eGFR, C3NeF, mg/kg). Output only the transcript — no quotes, labels or commentary. If there is no speech, output nothing.'

export interface TranscribeDeps {
  apiKey: string | undefined
  models: () => Promise<string[]>
  fetch: FetchLike
  log?: (msg: string, data?: unknown) => void
}

/** Returns [status, body] for the JSON response. */
export async function transcribe(body: { audio?: unknown; mimeType?: unknown }, deps: TranscribeDeps): Promise<[number, Record<string, unknown>]> {
  const log = deps.log ?? (() => {})
  if (!deps.apiKey) return [500, { error: 'تبدیل صدا به متن به GEMINI_API_KEY نیاز دارد.' }]
  const audio = typeof body.audio === 'string' ? body.audio : ''
  if (!audio) return [400, { error: 'audio is required' }]
  if (audio.length > MAX_AUDIO_B64) return [413, { error: 'ضبط خیلی طولانی است؛ حداکثر حدود ۲ دقیقه.' }]
  const mimeType = AUDIO_TYPES.has(String(body.mimeType)) ? String(body.mimeType) : 'audio/wav'

  // One request body for every attempt (the audio is large); each call is
  // capped at 25 s and the whole job at ~50 s, and the next model is tried
  // when one is busy or slow.
  const reqBody = JSON.stringify({
    contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: audio } }, { text: TRANSCRIBE_PROMPT }] }],
    generationConfig: { maxOutputTokens: 4000 },
  })
  const deadline = Date.now() + 50_000
  let res: Response | null = null
  let lastStatus = 0
  for (const gm of await deps.models()) {
    const left = deadline - Date.now()
    if (left < 5_000) break
    try {
      res = await deps.fetch(`${GEMINI_BASE}/models/${gm}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': deps.apiKey },
        body: reqBody,
        signal: AbortSignal.timeout(Math.min(25_000, left)),
      })
    } catch {
      log('transcribe timeout', gm)
      res = null
      lastStatus = 504
      continue
    }
    if (res.ok) {
      noteGeminiSuccess(gm)
      break
    }
    lastStatus = res.status
    log('transcribe failed', { model: gm, status: res.status })
    if (!RETRYABLE.has(res.status)) break
    res = null
  }
  if (!res || !res.ok) {
    return [
      502,
      {
        error:
          lastStatus === 429
            ? 'سهمیهٔ رایگان Gemini موقتاً پر شد؛ کمی بعد دوباره امتحان کن.'
            : lastStatus >= 500
              ? 'سرورهای رایگان Gemini الان شلوغ‌اند؛ چند لحظه بعد دوباره امتحان کن.'
              : `تبدیل صدا ناموفق بود (${lastStatus}).`,
      },
    ]
  }
  const j = (await res.json()) as { candidates?: { content?: { parts?: GeminiPart[] } }[] }
  const text = (j.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim()
  return [200, { text }]
}
