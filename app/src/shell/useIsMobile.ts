import { useSyncExternalStore } from 'react'

/** DESIGN / design/test.md: the mobile companion is anything under 768 px. */
export const MOBILE_QUERY = '(max-width: 767px)'

function subscribe(onChange: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {}
  const mql = window.matchMedia(MOBILE_QUERY)
  // Safari < 14 only has addListener.
  if (mql.addEventListener) mql.addEventListener('change', onChange)
  else mql.addListener(onChange)
  return () => {
    if (mql.removeEventListener) mql.removeEventListener('change', onChange)
    else mql.removeListener(onChange)
  }
}

function snapshot() {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(MOBILE_QUERY).matches
}

/** True below 768 px (matchMedia, live). */
export function useIsMobile(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
