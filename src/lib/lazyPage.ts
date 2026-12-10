// Route-level code splitting.
//
// Only the pages used on every ward round (dashboard, Today, patient list,
// patient chart, login) are in the main bundle; every other page -- and the
// patient chart's tabs other than Overview, and the charts -- is its own
// file, loaded the first time it is opened. All of them are still precached
// by the service worker, so they open offline too, and shortly after start-up
// they are fetched in the background so the first visit is instant.
import { lazy, type ComponentType } from 'react'

type ComponentProps<C> = C extends ComponentType<infer P> ? P : never
import { trackActivity } from './offlineFetch'

type Loader = () => Promise<unknown>

const loaders: Loader[] = []
const RELOAD_KEY = 'nephron:chunk-reload'

// After a new version is deployed the old page files are gone. A tab still
// running the old version then fails to load a page it hasn't opened yet:
// reload once to pick up the new version instead of showing a blank screen.
function reloadOnce(err: unknown): never {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0)
    if (Date.now() - last > 60_000) {
      sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
      window.location.reload()
    }
  } catch {
    // ignore
  }
  throw err
}

export function lazyPage<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  loaders.push(load)
  return lazy(() =>
    trackActivity(load()).then(
      (m) => ({ default: m[name] as ComponentType<ComponentProps<M[K]>> }),
      (err) => reloadOnce(err)
    )
  )
}

/** Fetch every lazy page in the background once the app is idle. */
export function prefetchPages(): void {
  const run = () => {
    let i = 0
    const next = () => {
      const load = loaders[i++]
      if (!load) return
      load().catch(() => undefined).finally(() => setTimeout(next, 50))
    }
    next()
  }
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void }).requestIdleCallback
  if (idle) idle(run, { timeout: 8000 })
  else setTimeout(run, 4000)
}
