import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

const BUILD_ID = ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.VERCEL_GIT_COMMIT_SHA ?? 'dev').slice(0, 7)

export default defineConfig({
  // Shown in the app so the owner can tell whether the phone runs the newest build.
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  plugins: [
    react(),
    // /version.json names the newest deployed build. It is never precached, so
    // an installed iPhone app stuck on an old service worker can notice it is
    // behind (src/lib/appUpdate.ts) and reload itself.
    {
      name: 'nephron-version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build: BUILD_ID }) })
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      // The app shell is precached so Nephron opens with no network. Supabase
      // API data is NOT cached here -- src/lib/offlineFetch.ts does that
      // network-first in IndexedDB, so online you always get fresh data.
      // Stored files (images/PDFs) and fonts are cached at runtime below.
      workbox: {
        globPatterns: ['**/*.{js,css,html,png,svg,ico,webp,woff2,json}'],
        globIgnores: ['**/version.json'],
        navigateFallback: '/index.html',
        // the three.js / charts bundles are bigger than workbox's 2 MB
        // default -- without this they'd be skipped and the app couldn't
        // start offline
        maximumFileSizeToCacheInBytes: 15 * 1024 * 1024,
        runtimeCaching: [
          // The dashboard hero's kidney model (~4 MB) is not precached, so
          // installing/updating the app stays light; it's fetched the first
          // time the dashboard opens and served from this cache afterwards
          // (online and offline).
          {
            urlPattern: ({ url }) => url.pathname.startsWith('/models/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'nephron-models',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 8 },
            },
          },
          // Google Fonts (Plus Jakarta Sans / Vazirmatn) so text looks the same offline
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\//,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'google-fonts-css' },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'google-fonts-files',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 365 },
            },
          },
          // Stored files (imaging, PDFs, chapter figures, attachments), opened
          // through short-lived signed URLs. The token is stripped from the
          // cache key so the saved copy is found again offline even though
          // every signed URL is different. Paths are unique per upload, so a
          // saved file never goes stale.
          {
            urlPattern: /^https:\/\/[^/]+\/storage\/v1\/object\/(sign|public)\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'nephron-files',
              cacheableResponse: { statuses: [200] },
              expiration: { maxEntries: 3000, purgeOnQuotaError: true },
              plugins: [
                {
                  // <img>/<a> loads are "no-cors" and would be stored as
                  // opaque responses, which can't be read back by fetch()
                  // (the offline viewer) and bloat storage. Supabase Storage
                  // sends CORS headers, so fetch them as normal CORS requests.
                  requestWillFetch: async ({ request }) =>
                    request.mode === 'no-cors' ? new Request(request.url, { mode: 'cors', credentials: 'omit' }) : request,
                  cacheKeyWillBeUsed: async ({ request }) =>
                    request.url.replace(/([?&])token=[^&]*&?/, '$1').replace(/[?&]$/, ''),
                },
              ],
            },
          },
        ],
      },
      includeAssets: ['kidneys-logo.png', 'splash/splash-poster.jpg'],
      manifest: {
        name: 'Nephron — Pediatric Nephrology Workspace',
        short_name: 'Nephron',
        description: 'Pediatric nephrology clinical workspace and study library.',
        start_url: '/',
        display: 'standalone',
        background_color: '#eef3fb',
        theme_color: '#12357a',
        icons: [
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
