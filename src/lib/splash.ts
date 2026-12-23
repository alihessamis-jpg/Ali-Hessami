// Hides the boot splash that index.html paints before any JS loads.
// Called once the auth check has finished (App → SplashGate), so the
// splash covers the whole cold start. It stays at least MIN_MS from page
// load so the logo reveal can finish, then fades out and is removed.
const MIN_MS = 1500

export function hideSplash(): void {
  if (typeof document === 'undefined') return
  const el = document.getElementById('splash')
  if (!el || el.dataset.hiding) return
  el.dataset.hiding = '1'
  const reduced = document.documentElement.classList.contains('force-reduced-motion')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  const wait = reduced ? 0 : Math.max(0, MIN_MS - performance.now())
  const fadeOut = () => {
    el.classList.add('splash--out')
    window.setTimeout(() => el.remove(), 320)
  }
  // the logo clip (index.html) finishes or is skipped before the splash goes
  const w = window as unknown as { __splashVideoDone?: boolean }
  window.setTimeout(() => {
    if (reduced || w.__splashVideoDone || !el.querySelector('video')) fadeOut()
    else window.addEventListener('splash-video-done', fadeOut, { once: true })
  }, wait)
}
