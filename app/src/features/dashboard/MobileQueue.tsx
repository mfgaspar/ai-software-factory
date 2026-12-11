import { AnimatePresence, motion } from 'motion/react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { WorkItem } from '@/api/types'
import type { AdvisoryRow } from '@/features/advisory/lists'
import { fast } from '@/lib/motion'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { Skeleton, StatusBadge, statusLabel } from '@/ui'
import { PrimaryActionButton, RowMenu } from './ItemActions'
import { CostText, DiffText, ReasonLine, StageCell, typeLabel } from './ItemBits'

/** Mobile companion (FR-09.1): one card per work item with its primary action. No table. */
export function MobileQueue({
  repo,
  items,
  actionableRows = [],
}: {
  repo: string
  items: WorkItem[] | undefined
  actionableRows?: AdvisoryRow[]
}) {
  const range = useDateRange()
  // What needs you comes first; the rest keep their order.
  const ordered = useMemo(() => {
    if (!items) return items
    const needs = new Set(actionableRows.map((row) => row.item.key))
    return [...items.filter((i) => needs.has(i.key)), ...items.filter((i) => !needs.has(i.key))]
  }, [items, actionableRows])
  if (!ordered)
    return (
      <div className="flex flex-col gap-3" aria-hidden>
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-40 w-full" />
        ))}
      </div>
    )
  return (
    <ul aria-label="Work items" className="flex flex-col gap-3">
      <AnimatePresence initial={false}>
        {ordered.map((item) => (
          <motion.li
            key={item.key}
            layout="position"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={fast}
            data-key={item.key}
            className="flex min-w-0 flex-col gap-3 rounded-sm border border-line bg-card p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-mono text-xs text-muted">
                  <span className="font-semibold text-ink">{item.key}</span>
                  {` · ${typeLabel(item.type)} · agent: ${item.engine}`}
                </span>
                <Link
                  to={projectPath(repo, `items/${encodeURIComponent(item.key)}`) + range.search}
                  className="font-medium break-words text-ink"
                >
                  {item.title}
                </Link>
              </div>
              <div className="flex flex-col items-end gap-1">
                <StatusBadge status={item.archived ? 'archived' : item.status} />
                {item.archived && <span className="text-xs text-muted">Was {statusLabel(item.status)}</span>}
              </div>
            </div>
            <ReasonLine item={item} className="max-w-none" />
            <StageCell item={item} />
            <div className="flex items-center justify-between gap-3">
              <CostText value={item.cost_usd} />
              <DiffText diff={item.diff} />
            </div>
            <div className="flex items-center gap-2">
              <PrimaryActionButton item={item} mobile fullWidth />
              <RowMenu item={item} />
            </div>
          </motion.li>
        ))}
      </AnimatePresence>
    </ul>
  )
}
