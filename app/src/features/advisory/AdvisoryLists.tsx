import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronDownIcon } from '@radix-ui/react-icons'
import { useId } from 'react'
import { Link } from 'react-router-dom'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { useIsMobile } from '@/shell/useIsMobile'
import { ItemActionsProvider, PrimaryActionButton } from '@/features/dashboard/ItemActions'
import { Button, Eyebrow } from '@/ui'
import type { AdvisoryRow } from './lists'
import { useAdvisory } from './useAdvisory'

/** "waiting 2 h": how long since `since` (ISO), at `now`. */
export function waitedFor(since: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000))
  if (minutes < 60) return `waiting ${minutes} min`
  const hours = Math.floor(minutes / 60)
  if (hours < 48) return `waiting ${hours} h`
  return `waiting ${Math.floor(hours / 24)} d`
}

function Row({
  row,
  others,
  showRepo,
  onShowMe,
  mobile,
  now,
  href,
}: {
  row: AdvisoryRow
  others: boolean
  showRepo: boolean
  onShowMe?: (row: AdvisoryRow) => void
  mobile: boolean
  now: number
  href: string
}) {
  return (
    <li data-testid="advisory-row" data-key={row.item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      {showRepo && <span className="text-xs text-muted">{row.repo}</span>}
      <span className="font-mono text-xs">{row.item.key}</span>
      <Link to={href} className="font-medium hover:underline">
        {row.item.title}
      </Link>
      <span className="basis-full text-sm text-muted">
        {others ? row.suggestion.waitingOn : row.suggestion.headline}
        {' · '}
        {waitedFor(row.suggestion.since, now)}
      </span>
      {!others && (
        <span className="ml-auto flex items-center gap-2">
          {onShowMe && row.suggestion.tour && !mobile && (
            <Button size="sm" variant="tertiary" aria-label={`Show me ${row.item.key}`} onClick={() => onShowMe(row)}>
              Show me
            </Button>
          )}
          <ItemActionsProvider repo={row.repo}>
            <PrimaryActionButton item={row.item} mobile={mobile} />
          </ItemActionsProvider>
        </span>
      )}
    </li>
  )
}

/** The link to a project's Pending filter, keeping the date range. */
export function usePendingHref(): (repo: string) => string {
  const range = useDateRange()
  return (repo) => projectPath(repo) + (range.search ? `${range.search}&status=pending` : '?status=pending')
}

interface Props {
  repos: string[]
  showRepo: boolean
  onShowMe?: (row: AdvisoryRow) => void
}

export function AdvisoryLists({ repos, showRepo, onShowMe }: Props) {
  const { lists, failed, running, nothing } = useAdvisory(repos)
  const range = useDateRange()
  const mobile = useIsMobile()
  const now = Date.now()
  const itemHref = (r: AdvisoryRow) => projectPath(r.repo, `items/${encodeURIComponent(r.item.key)}`) + range.search
  const pendingHref = usePendingHref()

  const headingId = useId()
  return (
    <div className="flex flex-col gap-4">
      <section aria-labelledby={headingId}>
        <Eyebrow as="h2" id={headingId}>
          Action needed
        </Eyebrow>
        {lists.forYou.length > 0 && (
          <ul className="divide-y divide-border">
            {lists.forYou.map((r) => (
              <Row key={`${r.repo}/${r.item.key}`} row={r} others={false} showRepo={showRepo} onShowMe={onShowMe} mobile={mobile} now={now} href={itemHref(r)} />
            ))}
          </ul>
        )}
        {lists.pending.map((p) => (
          <p key={p.repo} className="py-2 text-sm">
            <Link to={pendingHref(p.repo)} className="hover:underline">
              {showRepo ? `${p.repo}: ` : ''}
              {p.count} not started yet
            </Link>
          </p>
        ))}
        {nothing && (
          <p className="py-2 text-sm">
            Nothing needs you right now.
            {running > 0 && <span className="text-muted"> {running} running</span>}
          </p>
        )}
      </section>

      {lists.others.length > 0 && (
        <section aria-label={`Waiting on others (${lists.others.length})`}>
          <Collapsible.Root>
            <Collapsible.Trigger className="group flex items-center gap-1 text-sm font-medium">
              Waiting on others ({lists.others.length})
              <ChevronDownIcon aria-hidden className="transition-transform group-data-[state=open]:rotate-180" />
            </Collapsible.Trigger>
            <Collapsible.Content>
              <ul className="divide-y divide-border">
                {lists.others.map((r) => (
                  <Row key={`${r.repo}/${r.item.key}`} row={r} others showRepo={showRepo} onShowMe={onShowMe} mobile={mobile} now={now} href={itemHref(r)} />
                ))}
              </ul>
            </Collapsible.Content>
          </Collapsible.Root>
        </section>
      )}

      {failed.map((repo) => (
        <p key={repo} className="text-sm text-muted">
          Couldn't load {repo}.
        </p>
      ))}
    </div>
  )
}
