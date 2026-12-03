import { Link } from 'react-router-dom'
import type { WorkItem } from '@/api/types'
import { cn } from '@/lib/cn'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { Badge, Panel, Tip } from '@/ui'
import { waitingText } from '@/api/workItemActions'
import { PrimaryActionButton } from './ItemActions'

/** "Needs your attention": the dashboard's attention list. Hidden when empty. */
export function AttentionPanel({
  repo,
  items,
  className,
}: {
  repo: string
  items: WorkItem[] | undefined
  className?: string
}) {
  const range = useDateRange()
  if (!items?.length) return null
  return (
    <Panel
      title="Needs your attention"
      aria-label="Needs your attention"
      actions={<Badge variant="attention">{items.length}</Badge>}
      flush
      className={cn('desk:flex desk:min-h-0 desk:flex-col', className)}
      bodyClassName="desk:min-h-0 desk:flex-1 desk:overflow-y-auto"
    >
      <ul className="divide-y divide-line">
        {items.map((item) => (
          <li key={item.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
            <span className="w-14 shrink-0 font-mono text-xs font-semibold text-muted">{item.key}</span>
            <div className="flex min-w-0 flex-1 flex-col">
              <Link
                to={projectPath(repo, `items/${encodeURIComponent(item.key)}`) + range.search}
                className="truncate font-medium text-ink hover:underline hover:underline-offset-4"
              >
                {item.title}
              </Link>
              <Tip content={item.reason ?? undefined}>
                <span className="truncate font-mono text-xs text-muted">{waitingText(item)}</span>
              </Tip>
            </div>
            <PrimaryActionButton item={item} />
          </li>
        ))}
      </ul>
    </Panel>
  )
}
