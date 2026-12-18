import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { DateWindow } from '@/api/types'

export type RangePreset = '7d' | '30d' | 'all' | 'custom'

export interface DateRange {
  preset: RangePreset
  /** Custom range days (YYYY-MM-DD, both inclusive); undefined for presets. */
  sinceDate?: string
  untilDate?: string
  /** What the API gets: `since` inclusive, `until` exclusive (ISO datetimes). */
  window: DateWindow
  /** "Last 7 days", "Last 30 days", "All time", or a custom date range. */
  label: string
  setPreset(preset: Exclude<RangePreset, 'custom'>): void
  setCustom(sinceDate: string, untilDate?: string): void
  /** `?since=…&until=…` (or '') to carry the range on links to other screens. */
  search: string
}

const DAY = /^\d{4}-\d{2}-\d{2}$/
const PRESET_DAYS: Record<'7d' | '30d', number> = { '7d': 7, '30d': 30 }

/** Local midnight of a YYYY-MM-DD day, shifted by `addDays`. */
function localDay(day: string, addDays = 0): Date {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d + addDays)
}

export function todayString(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

const fmt = (day: string) => localDay(day).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

/**
 * Turn the URL's `since`/`until` into a range. `since` is `7d` / `30d` / `all` (the default
 * is 7d when absent) or a day; `until` is an inclusive day for custom ranges. Presets start at
 * local midnight N-1 days ago, so the query key stays stable during the day.
 */
export function parseRange(since: string | null, until: string | null, today = todayString()): Omit<DateRange, 'setPreset' | 'setCustom' | 'search'> {
  if (since && DAY.test(since)) {
    const untilDate = until && DAY.test(until) ? until : undefined
    return {
      preset: 'custom',
      sinceDate: since,
      untilDate,
      window: {
        since: localDay(since).toISOString(),
        until: untilDate ? localDay(untilDate, 1).toISOString() : undefined,
      },
      label: untilDate ? `${fmt(since)} – ${fmt(untilDate)}` : `Since ${fmt(since)}`,
    }
  }
  if (since === 'all') {
    return { preset: 'all', window: { all_time: true }, label: 'All time' }
  }
  const preset: '7d' | '30d' = since === '30d' ? '30d' : '7d'
  const days = PRESET_DAYS[preset]
  return {
    preset,
    window: { since: localDay(today, -(days - 1)).toISOString() },
    label: preset === '30d' ? 'Last 30 days' : 'Last 7 days',
  }
}

/** The top bar's date range, kept in the URL (`since`, `until`) and shared by every screen. */
export function useDateRange(): DateRange {
  const [params, setParams] = useSearchParams()
  const since = params.get('since')
  const until = params.get('until')
  const today = todayString()
  const parsed = useMemo(() => parseRange(since, until, today), [since, until, today])

  const update = useCallback(
    (nextSince: string | null, nextUntil: string | null) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextSince) next.set('since', nextSince)
          else next.delete('since')
          if (nextUntil) next.set('until', nextUntil)
          else next.delete('until')
          return next
        },
        { replace: true },
      )
    },
    [setParams],
  )

  const setPreset = useCallback(
    (p: Exclude<RangePreset, 'custom'>) => update(p === '7d' ? null : p === 'all' ? 'all' : p, null),
    [update],
  )
  const setCustom = useCallback(
    (s: string, u?: string) => {
      const [a, b] = u && u < s ? [u, s] : [s, u]
      update(a, b ?? null)
    },
    [update],
  )

  const search = useMemo(() => {
    const p = new URLSearchParams()
    if (since) p.set('since', since)
    if (until) p.set('until', until)
    const s = p.toString()
    return s ? `?${s}` : ''
  }, [since, until])

  return { ...parsed, setPreset, setCustom, search }
}

/** Screens that filter by the date range: the Projects overview and a project's dashboard. */
export function usesDateRange(pathname: string): boolean {
  return pathname === '/' || /^\/p\/[^/]+\/?$/.test(pathname)
}
