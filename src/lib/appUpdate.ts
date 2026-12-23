// Keeps the installed app (home-screen PWA, e.g. on iPad) on the latest
// version. iOS rarely re-checks the service worker on its own, so an iPad
// could keep running an old build for days. Check for a new version on start,
// whenever the app comes back to the foreground, and every 30 minutes; with
// registerType 'autoUpdate' the page reloads itself once the new one is ready.

import { registerSW } from 'virtual:pwa-register'

// Second safety net: compare this build with /version.json (never cached). If
// the server has a newer build, drop the cached shell and reload — at most once
// per new build, so a bad network can't cause a reload loop. Offline drafts and
// queued notes live in localStorage/IndexedDB and are kept.
async function checkServerVersion(): Promise<void> {
  if (__BUILD_ID__ === 'dev' || !navigator.onLine) return
  try {
    const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!res.ok) return
    const { build } = (await res.json()) as { build?: string }
    if (!build || build === __BUILD_ID__) return
    const tried = window.sessionStorage.getItem('nephron.forcedUpdateTo')
    if (tried === build) return
    window.sessionStorage.setItem('nephron.forcedUpdateTo', build)
    await forceAppUpdate()
  } catch {
    // offline / transient
  }
}

export function startAppUpdates(): void {
  checkServerVersion()
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkServerVersion()
  })
  if (!('serviceWorker' in navigator)) return
  registerSW({
    immediate: true,
    onRegisteredSW(swUrl, registration) {
      if (!registration) return
      const check = async () => {
        if (!navigator.onLine || registration.installing) return
        try {
          // bypass the HTTP cache so a new sw.js is always seen
          const res = await fetch(swUrl, { cache: 'no-store', headers: { 'cache-control': 'no-cache' } })
          if (res.status === 200) await registration.update()
        } catch {
          // offline / transient -- try again next time
        }
      }
      check()
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check()
      })
      window.setInterval(check, 30 * 60 * 1000)
    },
  })
}

// Manual escape hatch when an installed iPhone/iPad app is stuck on an old
// build: drop the service worker and its caches, then reload from the network.
// Only the app shell is cached there -- patient data and offline drafts live in
// IndexedDB / localStorage and are not touched.
export async function forceAppUpdate(): Promise<void> {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? []
    await Promise.all(regs.map((r) => r.unregister()))
    if ('caches' in window) {
      const keys = await caches.keys()
      await Promise.all(keys.filter((k) => k.startsWith('workbox-precache')).map((k) => caches.delete(k)))
    }
  } catch {
    /* ignore -- reload anyway */
  }
  window.location.reload()
}

export function buildLabel(): string {
  const d = new Date(__BUILD_TIME__)
  return `${__BUILD_ID__} · ${Number.isNaN(d.getTime()) ? '' : d.toLocaleString('fa-IR', { dateStyle: 'short', timeStyle: 'short' })}`
}
