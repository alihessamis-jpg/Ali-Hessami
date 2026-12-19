// Keeps the installed app (home-screen PWA, e.g. on iPad) on the latest
// version. iOS rarely re-checks the service worker on its own, so an iPad
// could keep running an old build for days. Check for a new version on start,
// whenever the app comes back to the foreground, and every 30 minutes; with
// registerType 'autoUpdate' the page reloads itself once the new one is ready.

import { registerSW } from 'virtual:pwa-register'

export function startAppUpdates(): void {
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
