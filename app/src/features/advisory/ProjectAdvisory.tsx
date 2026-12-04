import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronDownIcon, TargetIcon } from '@radix-ui/react-icons'
import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { useIsMobile } from '@/shell/useIsMobile'
import { ItemActionsProvider, PrimaryActionButton } from '@/features/dashboard/ItemActions'
import { Badge, IconButton, Tip } from '@/ui'
import { usePendingHref, waitedFor } from './AdvisoryLists'
import type { AdvisoryRow } from './lists'

/** "2 h": the wait without the word, for compact rows. */
const shortWait = (since: string, now: number) => waitedFor(since, now).replace(/^waiting /, '')

/** One item in two tight lines: key and title with its action; the suggestion and the wait. */
function CompactRow({ row, href, now, mobile, onShowMe }: { row: AdvisoryRow; href: string; now: number; mobile: boolean; onShowMe?: (row: AdvisoryRow) => void }) {
  const { item, suggestion } = row
  return (
    <li data-testid="advisory-row" data-key={item.key} className="flex min-w-0 items-center gap-2 py-1.5">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-baseline gap-2 text-sm">
          <span className="shrink-0 font-mono text-xs text-muted">{item.key}</span>
          <Link to={href} className="truncate font-medium hover:underline" title={item.title}>
            {item.title}
          </Link>
        </span>
        <span className="truncate text-xs text-muted" title={suggestion.headline}>
          {suggestion.headline} · {shortWait(suggestion.since, now)}
        </span>
      </div>
      {onShowMe && suggestion.tour && !mobile && (
        <Tip content="Show me">
          <IconButton size="sm" variant="ghost" aria-label={`Show me ${item.key}`} onClick={() => onShowMe(row)}>
            <TargetIcon aria-hidden />
          </IconButton>
        </Tip>
      )}
      <span className="flex min-w-24 justify-end">
        <ItemActionsProvider repo={row.repo}>
          <PrimaryActionButton item={item} mobile={mobile} />
        </ItemActionsProvider>
      </span>
    </li>
  )
}

/**
 * A project card's "Action needed" section: open to compact rows, then the project's not-started and
 * waiting-on-others counts as quiet links.
 */
export function ProjectAdvisory({
  repo,
  rows,
  pending,
  others,
  onShowMe,
}: {
  repo: string
  rows: AdvisoryRow[]
  /** Manual not-started items for you in this project. */
  pending: number
  /** This project's rows waiting on someone else. */
  others: number
  onShowMe?: (row: AdvisoryRow) => void
}) {
  const range = useDateRange()
  const mobile = useIsMobile()
  const pendingHref = usePendingHref()
  const now = Date.now()
  if (rows.length === 0 && pending === 0 && others === 0) return null
  const itemHref = (r: AdvisoryRow) => projectPath(r.repo, `items/${encodeURIComponent(r.item.key)}`) + range.search

  return (
    <section aria-label={`Action needed in ${repo}`} className="border-t border-line pt-3">
      <Collapsible.Root defaultOpen>
        <Collapsible.Trigger className="group flex w-full items-center gap-2 text-left text-sm font-medium">
          Action needed
          <Badge variant={rows.length > 0 ? 'attention' : 'neutral'} className="tabular-nums">
            {rows.length}
          </Badge>
          <ChevronDownIcon aria-hidden className="ml-auto transition-transform group-data-[state=open]:rotate-180" />
        </Collapsible.Trigger>
        <Collapsible.Content>
          {rows.length > 0 && (
            <ul className="mt-1 divide-y divide-line">
              {rows.map((r) => (
                <CompactRow key={r.item.key} row={r} href={itemHref(r)} now={now} mobile={mobile} onShowMe={onShowMe} />
              ))}
            </ul>
          )}
          {(pending > 0 || others > 0) && (
            <p className={cn('flex flex-wrap gap-x-3 text-xs text-muted', rows.length > 0 ? 'pt-1.5' : 'pt-1')}>
              {pending > 0 && (
                <Link to={pendingHref(repo)} className="hover:underline">
                  {pending} not started yet
                </Link>
              )}
              {others > 0 && (
                <Link to={projectPath(repo) + range.search} className="hover:underline">
                  {others} waiting on others
                </Link>
              )}
            </p>
          )}
        </Collapsible.Content>
      </Collapsible.Root>
    </section>
  )
}
