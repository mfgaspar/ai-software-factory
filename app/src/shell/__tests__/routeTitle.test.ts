import { describe, expect, it } from 'vitest'
import { routeTitle } from '../routeTitle'
import { usesDateRange } from '../dateRange'

describe('routeTitle', () => {
  it('names each route so tabs and history are distinguishable', () => {
    expect(routeTitle('/')).toBe('Projects')
    expect(routeTitle('/audit')).toBe('Audit')
    expect(routeTitle('/p/billing')).toBe('billing')
    expect(routeTitle('/p/billing/foundation')).toBe('Intention & Foundation · billing')
    expect(routeTitle('/p/billing/items/CB-7')).toBe('CB-7 · billing')
    expect(routeTitle('/nowhere')).toBe('Not found')
  })
  it('shows the date range only where it filters', () => {
    expect(usesDateRange('/')).toBe(true)
    expect(usesDateRange('/p/billing')).toBe(true)
    expect(usesDateRange('/p/billing/items/CB-7')).toBe(false)
    expect(usesDateRange('/audit')).toBe(false)
  })
})
