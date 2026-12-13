/**
 * Synchronous check for "may this animate?" — for libraries like recharts
 * that take a plain boolean prop. Honors the OS reduced-motion setting and
 * the in-app Settings → Animations switch (see animationsPreference.ts).
 */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined') return false
  if (document.documentElement.classList.contains('force-reduced-motion')) return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
