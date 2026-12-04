import { useMemo } from 'react'
import { useMe, useRepoWorkItems } from '@/api/queries'
import type { WorkItem } from '@/api/types'
import { type AdvisoryGroups, groupSuggestions } from './lists'

export interface Advisory {
  lists: AdvisoryGroups
  loading: boolean
  /** Projects whose request failed: left out, the others still show. */
  failed: string[]
  /** Items in progress. */
  running: number
  /** Action-needed rows per project, for the projects that loaded. */
  forYouIn: Record<string, number>
  /** Settled, something loaded (or there is nothing to load), and nothing is for you. */
  nothing: boolean
}

/** What needs the signed-in person across `repos`. */
export function useAdvisory(repos: string[]): Advisory {
  const me = useMe()
  const results = useRepoWorkItems(repos)
  const stamp = results.map((r) => `${r.dataUpdatedAt}:${r.status}`).join('|')
  const key = repos.join('\n')

  return useMemo(() => {
    const entries: { repo: string; items: WorkItem[] }[] = []
    const failed: string[] = []
    const forYouIn: Record<string, number> = {}
    let running = 0
    results.forEach((r, i) => {
      const repo = repos[i]
      if (!repo) return
      if (r.data) {
        entries.push({ repo, items: r.data })
        forYouIn[repo] = 0
        running += r.data.filter((it) => it.status === 'started').length
      } else if (r.isError) failed.push(repo)
    })
    const lists = groupSuggestions(entries, me.data)
    for (const row of lists.forYou) forYouIn[row.repo]++
    const loading = me.isPending || results.some((r) => r.isPending)
    const nothing =
      !loading && (repos.length === 0 || failed.length < repos.length) && lists.forYou.length === 0 && lists.pending.length === 0
    return { lists, loading, failed, running, forYouIn, nothing }
    // `results` is a fresh array each render; stamp/key stand in for its contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp, key, me.data, me.isPending])
}
