/** The places on the item screen a tour can point at. */
export type TourTarget =
  'item-header' | 'reason' | 'gate-review' | 'gate-note' | 'gate-buttons' | 'failed-step' | 'primary-action'

/** Spread on the element a tour step points at: `<div {...tourTarget('reason')}>`. */
export const tourTarget = (name: TourTarget) => ({ 'data-advisory': name })

/** The element marked with `tourTarget(name)`, if it's on screen. */
export const findTourTarget = (name: TourTarget) => document.querySelector<HTMLElement>(`[data-advisory="${name}"]`)
