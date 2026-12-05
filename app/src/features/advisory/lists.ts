/*
 * Turns each project's work items into the two lists Advisory shows: what needs you, and what
 * waits on somebody else. Manual pending items are not rows: they are counted once per project.
 */
import type { Me, WorkItem } from '@/api/types'
import { type Suggestion, suggestFor } from './suggest'

export interface AdvisoryRow {
  repo: string
  item: WorkItem
  suggestion: Suggestion
}

export interface AdvisoryGroups {
  /** Manual pending excluded. */
  forYou: AdvisoryRow[]
  others: AdvisoryRow[]
  /** Manual pending for you, per repo; repos with count > 0 only. */
  pending: { repo: string; count: number }[]
  /** forYou.length */
  badge: number
}

function byUrgency(a: AdvisoryRow, b: AdvisoryRow): number {
  return (
    a.suggestion.rank - b.suggestion.rank ||
    (a.suggestion.since < b.suggestion.since ? -1 : a.suggestion.since > b.suggestion.since ? 1 : 0) ||
    (a.item.key < b.item.key ? -1 : a.item.key > b.item.key ? 1 : 0)
  )
}

export function groupSuggestions(
  entries: { repo: string; items: WorkItem[] }[],
  me: Me | null | undefined,
): AdvisoryGroups {
  const forYou: AdvisoryRow[] = []
  const others: AdvisoryRow[] = []
  const pending: { repo: string; count: number }[] = []

  for (const { repo, items } of entries) {
    let count = 0
    for (const item of items) {
      if (item.archived) continue
      const suggestion = suggestFor(item, { repo, me })
      if (!suggestion) continue
      if (suggestion.situation === 'pending') {
        // Manual pending is never a row: counted when it is yours, otherwise nobody's business here.
        if (suggestion.forYou) count++
        continue
      }
      ;(suggestion.forYou ? forYou : others).push({ repo, item, suggestion })
    }
    if (count > 0) pending.push({ repo, count })
  }

  forYou.sort(byUrgency)
  others.sort(byUrgency)
  return { forYou, others, pending, badge: forYou.length }
}
