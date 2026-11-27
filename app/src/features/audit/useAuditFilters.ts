import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { AuditFilters } from '@/api/types'

/**
 * The audit filters, kept in the URL. Days use `from`/`to` (YYYY-MM-DD, local days, both
 * inclusive) so they don't collide with the top bar's `since`/`until` date range.
 */
export const FILTER_KEYS = ['repo', 'user', 'action', 'work_item', 'from', 'to'] as const
export type FilterKey = (typeof FILTER_KEYS)[number]

const DAY = /^\d{4}-\d{2}-\d{2}$/

function localDay(day: string, addDays = 0): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + addDays)
}

export function toAuditFilters(values: Partial<Record<FilterKey, string>>): AuditFilters {
  const f: AuditFilters = {}
  if (values.repo) f.repo = values.repo
  if (values.user) f.user = values.user
  if (values.action) f.action = values.action
  if (values.work_item) f.work_item = values.work_item
  // since/until are both inclusive on the server: the last instant of the `to` day.
  if (values.from && DAY.test(values.from)) f.since = localDay(values.from).toISOString()
  if (values.to && DAY.test(values.to)) f.until = new Date(localDay(values.to, 1).getTime() - 1).toISOString()
  return f
}

export function useAuditFilters() {
  const [params, setParams] = useSearchParams()
  const values = useMemo(
    () => Object.fromEntries(FILTER_KEYS.map((k) => [k, params.get(k) ?? ''])) as Record<FilterKey, string>,
    [params],
  )
  const filters = useMemo(() => toAuditFilters(values), [values])
  const set = useCallback(
    (patch: Partial<Record<FilterKey, string | null>>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          for (const [k, v] of Object.entries(patch)) {
            if (v) next.set(k, v)
            else next.delete(k)
          }
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  const clear = useCallback(() => set(Object.fromEntries(FILTER_KEYS.map((k) => [k, null]))), [set])
  const active = FILTER_KEYS.some((k) => values[k])
  return { values, filters, set, clear, active }
}
