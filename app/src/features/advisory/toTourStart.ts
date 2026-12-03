import { useCallback, useEffect, useRef } from 'react'
import type { AdvisoryGroups, AdvisoryRow } from './lists'
import { useAdvisory } from './useAdvisory'
import { TOURS } from './tour/tours'
import { type TourStart, useTour } from './tour/TourProvider'

const single = (r: AdvisoryRow): TourStart => {
  const tourId = r.suggestion.tour ?? undefined
  return { repo: r.repo, key: r.item.key, tourId, steps: tourId ? TOURS[tourId] : [] }
}

/**
 * `row` as a tour to start; `rest` (read when the tour ends) are the ones that follow: those
 * with a tour, `row` itself left out.
 */
export function toTourStart(row: AdvisoryRow, rest: () => AdvisoryRow[]): TourStart {
  return {
    ...single(row),
    remaining: () =>
      rest()
        .filter((r) => r.suggestion.tour && r !== row && !(r.repo === row.repo && r.item.key === row.item.key))
        .map(single),
  }
}

/** Starts the tour of a row; whoever is still waiting in `lists.forYou` follows it. */
export function useStartTour(lists: AdvisoryGroups): (row: AdvisoryRow) => void {
  const { start } = useTour()
  const latest = useRef(lists)
  useEffect(() => {
    latest.current = lists
  })
  return useCallback((row: AdvisoryRow) => start(toTourStart(row, () => latest.current.forYou)), [start])
}

/** "Show me" for the lists over `repos`. */
export function useShowMe(repos: string[]): (row: AdvisoryRow) => void {
  return useStartTour(useAdvisory(repos).lists)
}
