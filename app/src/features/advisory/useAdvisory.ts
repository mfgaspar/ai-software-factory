import { useMemo } from 'react'
import { useMe, useRepoWorkItems } from '@/api/queries'
import type { WorkItem } from '@/api/types'
import { type AdvisoryGroups, groupSuggestions } from './lists'

/**
 * What needs the signed-in person across `repos`. A project whose request failed is listed in
 * `failed` and left out; the others still show. `running` counts items in progress.
 */
export function useAdvisory(repos: string[]): { lists: AdvisoryGroups; loading: boolean; failed: string[]; running: number } {
  const me = useMe()
  const results = useRepoWorkItems(repos)
  const stamp = results.map((r) => `${r.dataUpdatedAt}:${r.status}`).join('|')
  const key = repos.join('\n')

  return useMemo(() => {
    const entries: { repo: string; items: WorkItem[] }[] = []
    const failed: string[] = []
    let running = 0
    results.forEach((r, i) => {
      const repo = repos[i]
      if (!repo) return
      if (r.data) {
        entries.push({ repo, items: r.data })
        running += r.data.filter((it) => it.status === 'started').length
      } else if (r.isError) failed.push(repo)
    })
    return {
      lists: groupSuggestions(entries, me.data),
      loading: me.isPending || results.some((r) => r.isPending),
      failed,
      running,
    }
    // `results` is a fresh array each render; stamp/key stand in for its contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, key, me.data, me.isPending])
}
