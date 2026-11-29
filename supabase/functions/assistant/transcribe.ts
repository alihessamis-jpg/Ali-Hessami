// Voice input: the browser records a short WAV clip; Gemini transcribes it.
// When every Gemini model is busy / rate-limited / slow, Groq's speech-to-text
// (OpenAI-compatible /audio/transcriptions, model from GROQ_TRANSCRIBE_MODEL)
// is the backup. Audio is never stored or logged.

import type { FetchLike } from '../_shared/ai/providerTypes.ts'
import { GEMINI_BASE, noteGeminiSuccess, type GeminiPart } from '../_shared/ai/providers/gemini.ts'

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
  /** optional backup: Groq speech-to-text */
  groq?: { apiKey: string | undefined; model: string | undefined; baseUrl?: string }
}

// Whisper takes a short context prompt (style / vocabulary hint, ≤ 224 tokens).
const WHISPER_PROMPT = 'گزارش بالینی نفرولوژی کودکان به فارسی با اصطلاحات انگلیسی: prednisolone, eGFR, creatinine, C3NeF, mg/kg, nephrotic syndrome.'

function base64ToBytes(b64: string) {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function groqTranscribe(audio: string, mimeType: string, deps: TranscribeDeps, timeoutMs: number): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const g = deps.groq!
  const form = new FormData()
  const ext = mimeType.split('/')[1]?.replace('mpeg', 'mp3') ?? 'wav'
  form.append('file', new Blob([base64ToBytes(audio)], { type: mimeType }), `audio.${ext}`)
  form.append('model', g.model!)
  form.append('response_format', 'json')
  form.append('temperature', '0')
  form.append('prompt', WHISPER_PROMPT)
  try {
    const res = await deps.fetch(`${(g.baseUrl || 'https://api.groq.com/openai/v1').replace(/\/$/, '')}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${g.apiKey}` },
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return { ok: false, status: res.status }
    const j = (await res.json()) as { text?: string }
    return { ok: true, text: String(j.text ?? '').trim() }
  } catch {
    return { ok: false, status: 504 }
  }
}

/** Returns [status, body] for the JSON response. */
export async function transcribe(body: { audio?: unknown; mimeType?: unknown }, deps: TranscribeDeps): Promise<[number, Record<string, unknown>]> {
  const log = deps.log ?? (() => {})
  const groqReady = !!(deps.groq?.apiKey && deps.groq?.model)
  if (!deps.apiKey && !groqReady) return [500, { error: 'تبدیل صدا به متن به GEMINI_API_KEY (یا GROQ_API_KEY + GROQ_TRANSCRIBE_MODEL) نیاز دارد.' }]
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
  for (const gm of deps.apiKey ? await deps.models() : []) {
    const left = deadline - Date.now()
    // keep ~20 s for the Groq backup when it is configured
    if (left < (groqReady ? 22_000 : 5_000)) break
    try {
      res = await deps.fetch(`${GEMINI_BASE}/models/${gm}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': deps.apiKey! },
        body: reqBody,
        signal: AbortSignal.timeout(Math.min(groqReady ? 18_000 : 25_000, left)),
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
  if ((!res || !res.ok) && groqReady && (lastStatus === 0 || RETRYABLE.has(lastStatus) || !deps.apiKey)) {
    const g = await groqTranscribe(audio, mimeType, deps, Math.max(5_000, Math.min(25_000, deadline - Date.now() + 5_000)))
    if (g.ok) {
      log('transcribed by groq', { model: deps.groq!.model })
      return [200, { text: g.text }]
    }
    log('groq transcribe failed', { status: g.status })
    lastStatus = g.status
  }
  if (!res || !res.ok) {
    return [
      502,
      {
        error:
          lastStatus === 429
            ? 'سهمیهٔ رایگان تبدیل صدا موقتاً پر شد؛ کمی بعد دوباره امتحان کن.'
            : lastStatus >= 500
              ? 'سرویس‌های تبدیل صدا الان شلوغ‌اند؛ چند لحظه بعد دوباره امتحان کن.'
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
