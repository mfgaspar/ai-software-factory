import { useCallback, useSyncExternalStore } from 'react'

/** DESIGN / design/test.md: the mobile companion is anything under 768 px. */
export const MOBILE_QUERY = '(max-width: 767px)'

/** Under 1200 px the top bar folds Workflows / Audit / Settings into "More" and shortens "New". */
export const NARROW_TOP_BAR_QUERY = '(max-width: 1199px)'

function matches(query: string) {
  return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches
}

/** True while `query` matches (matchMedia, live). False where matchMedia doesn't exist. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => {}
      const mql = window.matchMedia(query)
      // Safari < 14 only has addListener.
      if (mql.addEventListener) mql.addEventListener('change', onChange)
      else mql.addListener(onChange)
      return () => {
        if (mql.removeEventListener) mql.removeEventListener('change', onChange)
        else mql.removeListener(onChange)
      }
    },
    [query],
  )
  return useSyncExternalStore(subscribe, () => matches(query), () => false)
}

/** True below 768 px (matchMedia, live). */
export function useIsMobile(): boolean {
  return useMediaQuery(MOBILE_QUERY)
}
