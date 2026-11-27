import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import type { WorkItemType } from '@/api/types'
import { WORK_ITEM_STATUSES, type WorkItemStatus } from '@/ui'

export const SEARCH_DEBOUNCE_MS = 250

function asStatus(v: string | null): WorkItemStatus | undefined {
  return WORK_ITEM_STATUSES.includes(v as WorkItemStatus) ? (v as WorkItemStatus) : undefined
}

function asType(v: string | null): WorkItemType | undefined {
  return v === 'feature' || v === 'bug' ? v : undefined
}

/**
 * The queue's filters. Status and type live in the URL (`?status=`, `?type=`, next to the
 * date range's `since`/`until`); the search box is local and reaches the server 250 ms after
 * the last keystroke.
 */
export function useQueueFilters() {
  const [params, setParams] = useSearchParams()
  const status = asStatus(params.get('status'))
  const type = asType(params.get('type'))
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

  const setStatus = useCallback((s: WorkItemStatus | undefined) => setParam('status', s), [setParam])
  const setType = useCallback((t: WorkItemType | undefined) => setParam('type', t), [setParam])

  const clear = useCallback(() => {
    setSearch('')
    setQ('')
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete('status')
        next.delete('type')
        return next
      },
      { replace: true },
    )
  }, [setParams])

  return { status, type, search, setSearch, q, setStatus, setType, clear }
}
