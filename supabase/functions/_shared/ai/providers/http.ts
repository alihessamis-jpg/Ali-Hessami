// Shared HTTP plumbing for the provider adapters: POST with a first-response
// timeout, and an SSE line reader with an idle (stall) timeout. Failures are
// always thrown as a classified ProviderError.

import { classifyHttp, classifyThrown, ProviderError } from '../errorClassifier.ts'
import type { FetchLike, ProviderId } from '../providerTypes.ts'

export interface HttpOpts {
  provider: ProviderId
  fetch: FetchLike
  timeoutMs: number
  signal: AbortSignal
}

/** POST JSON; resolves only for 2xx (body unread). */
export async function post(o: HttpOpts, url: string, headers: Record<string, string>, body: unknown): Promise<{ res: Response; ctrl: AbortController }> {
  const ctrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    ctrl.abort()
  }, o.timeoutMs)
  const onParentAbort = () => ctrl.abort()
  if (o.signal.aborted) ctrl.abort()
  else o.signal.addEventListener('abort', onParentAbort, { once: true })
  let res: Response
  try {
    res = await o.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal })
  } catch (e) {
    throw classifyThrown(o.provider, e, timedOut || o.signal.aborted)
  } finally {
    clearTimeout(timer)
    o.signal.removeEventListener('abort', onParentAbort)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw classifyHttp(o.provider, res.status, text, res.headers)
  }
  return { res, ctrl }
}

/** POST and parse a JSON (non-streaming) response, all within the timeout. */
export async function postForJson<T>(o: HttpOpts, url: string, headers: Record<string, string>, body: unknown): Promise<T> {
  const { res } = await post(o, url, headers, body)
  try {
    return (await withTimeout(o, res.json() as Promise<T>)) as T
  } catch (e) {
    if (e instanceof ProviderError) throw e
    throw new ProviderError(o.provider, 'server', res.status, `unparseable response: ${(e as Error)?.message ?? e}`)
  }
}

function withTimeout<T>(o: HttpOpts, p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const t = new Promise<never>((_, rej) => {
    timer = setTimeout(() => rej(new ProviderError(o.provider, 'timeout', 0, 'response body timed out')), o.timeoutMs)
  })
  return Promise.race([p, t]).finally(() => clearTimeout(timer))
}

/**
 * Reads an SSE body line by line and calls onData with each `data:` payload.
 * A gap longer than timeoutMs between chunks aborts the stream (timeout).
 */
export async function readSse(o: HttpOpts, res: Response, ctrl: AbortController, onData: (data: string) => void): Promise<void> {
  if (!res.body) throw new ProviderError(o.provider, 'server', res.status, 'empty body')
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  const handle = (line: string) => {
    if (!line.startsWith('data:')) return
    const raw = line.slice(5).trim()
    if (raw) onData(raw)
  }
  for (;;) {
    let timer: ReturnType<typeof setTimeout> | undefined
    let chunk: ReadableStreamReadResult<Uint8Array>
    try {
      chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new ProviderError(o.provider, 'timeout', 0, 'stream stalled')), o.timeoutMs)
        }),
      ])
    } catch (e) {
      ctrl.abort()
      reader.cancel().catch(() => {})
      throw classifyThrown(o.provider, e, o.signal.aborted)
    } finally {
      clearTimeout(timer)
    }
    if (chunk.done) break
    buf += dec.decode(chunk.value, { stream: true })
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      handle(buf.slice(0, i).replace(/\r$/, ''))
      buf = buf.slice(i + 1)
    }
  }
  if (buf) handle(buf.replace(/\r$/, ''))
}

/** Strips ```json fences some models wrap around JSON output. */
export function stripJsonFence(text: string): string {
  const t = text.trim()
  const m = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  return m ? m[1] : t
}
