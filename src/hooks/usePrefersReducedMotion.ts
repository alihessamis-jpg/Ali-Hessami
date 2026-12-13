import { useEffect, useState } from 'react'

/**
 * True when motion should be minimal: either the OS-level
 * prefers-reduced-motion setting, or the in-app Settings → Animations
 * switch (applied as `.force-reduced-motion` on <html>, see
 * lib/animationsPreference.ts).
 */
function readReduced(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.classList.contains('force-reduced-motion')
  )
}

export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReduced)

  useEffect(() => {
    const mql = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setReduced(readReduced())
    mql.addEventListener('change', onChange)
    const obs = new MutationObserver(onChange)
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    return () => {
      mql.removeEventListener('change', onChange)
      obs.disconnect()
    }
  }, [])

  return reduced
}
