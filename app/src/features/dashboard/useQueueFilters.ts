import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { WorkItemType } from '@/api/types'
import { WORK_ITEM_STATUSES, type QueueStatus, type WorkItemStatus } from '@/ui'

export const SEARCH_DEBOUNCE_MS = 250
export const DEFAULT_QUEUE_STATUSES = WORK_ITEM_STATUSES.filter((status) => status !== 'completed')

function asStatus(v: string | null): WorkItemStatus | undefined {
  return WORK_ITEM_STATUSES.includes(v as WorkItemStatus) ? (v as WorkItemStatus) : undefined
}

function asType(v: string | null): WorkItemType | undefined {
  return v === 'feature' || v === 'bug' ? v : undefined
}

function selectedStatuses(params: URLSearchParams): WorkItemStatus[] {
  const values = params.getAll('status')
  if (values.length === 0) return DEFAULT_QUEUE_STATUSES
  if (values.length === 1 && values[0] === 'none') return []
  return [...new Set(values.flatMap((value) => value.split(',')).map(asStatus).filter(
    (status): status is WorkItemStatus => status !== undefined,
  ))]
}

function writeStatuses(params: URLSearchParams, statuses: WorkItemStatus[]) {
  params.delete('status')
  const selected = WORK_ITEM_STATUSES.filter((status) => statuses.includes(status))
  const isDefault =
    selected.length === DEFAULT_QUEUE_STATUSES.length &&
    DEFAULT_QUEUE_STATUSES.every((status) => selected.includes(status))
  if (!isDefault) {
    for (const status of selected.length ? selected : ['none']) params.append('status', status)
  }
}

/**
 * The queue's filters. Status, type, and the Action needed toggle live in the URL next to the date
 * range's `since`/`until`; the search box is local and reaches the server 250 ms after typing.
 */
export function useQueueFilters() {
  const [params, setParams] = useSearchParams()
  const statuses = selectedStatuses(params)
  const type = asType(params.get('type'))
  const forYou = params.get('forYou') === '1'
  const archived = params.get('archived') === '1'
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')

  useEffect(() => {
    const t = setTimeout(() => setQ(search.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [search])

  const setParam = useCallback(
    (name: string, value: string | undefined) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (value) next.set(name, value)
          else next.delete(name)
          return next
        },
        { replace: true },
      ),
    [setParams],
  )

  const setStatuses = useCallback(
    (nextStatuses: WorkItemStatus[]) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          writeStatuses(next, nextStatuses)
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  const setQueueStatuses = useCallback(
    (selected: QueueStatus[]) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          writeStatuses(next, selected.filter((status): status is WorkItemStatus => status !== 'archived'))
          if (selected.includes('archived')) next.set('archived', '1')
          else next.delete('archived')
          return next
        },
        { replace: true },
      ),
    [setParams],
  )
  const setType = useCallback((t: WorkItemType | undefined) => setParam('type', t), [setParam])
  const setForYou = useCallback(
    (enabled: boolean, includeStatuses: WorkItemStatus[] = []) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (enabled) writeStatuses(next, [...selectedStatuses(next), ...includeStatuses])
          if (enabled) next.set('forYou', '1')
          else next.delete('forYou')
          return next
        },
        { replace: true },
      ),
    [setParams],
  )

  const clear = useCallback(() => {
    setSearch('')
    setQ('')
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('status')
        next.delete('type')
        next.delete('forYou')
        next.delete('archived')
        return next
      },
      { replace: true },
    )
  }, [setParams])

  return { statuses, archived, type, forYou, search, setSearch, q, setStatuses, setQueueStatuses, setType, setForYou, clear }
}
