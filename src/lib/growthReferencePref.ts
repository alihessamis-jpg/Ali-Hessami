// Which growth reference the Growth tab uses under 2 years (WHO or CDC 2000,
// see lib/growth.ts). Kept per device in localStorage; every Growth tab and
// the history wizard read the same setting, and a change reaches them all.
import { useEffect, useState } from 'react'
import type { GrowthReference } from './growth'

const STORAGE_KEY = 'nephron.growthReference'
const EVENT = 'nephron:growth-reference'

export function getGrowthReference(): GrowthReference {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'cdc' ? 'cdc' : 'who'
  } catch {
    return 'who'
  }
}

export function setGrowthReference(ref: GrowthReference) {
  try {
    window.localStorage.setItem(STORAGE_KEY, ref)
  } catch {
    // private mode / storage off: the choice lasts for this page only
  }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: ref }))
}

export function useGrowthReference(): [GrowthReference, (ref: GrowthReference) => void] {
  const [ref, setRef] = useState<GrowthReference>(getGrowthReference)
  useEffect(() => {
    const onChange = (e: Event) => setRef((e as CustomEvent<GrowthReference>).detail)
    window.addEventListener(EVENT, onChange)
    return () => window.removeEventListener(EVENT, onChange)
  }, [])
  return [ref, setGrowthReference]
}
