import { AnimatePresence, motion } from 'motion/react'
import { Link } from 'react-router-dom'
import type { WorkItem } from '@/api/types'
import { fast } from '@/lib/motion'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { Skeleton, StatusBadge, Table, TBody, Td, Th, THead, Tr } from '@/ui'
import { PrimaryActionButton, RowMenu } from './ItemActions'
import { CostText, DiffText, LabelChip, PriorityBadge, ReasonLine, StageCell, typeLabel } from './ItemBits'

/** Screen 3's queue: one row per work item with its state-specific action and a row menu. */
export function QueueTable({ repo, items, loading }: { repo: string; items: WorkItem[] | undefined; loading: boolean }) {
  const range = useDateRange()
  return (
    <Table
      aria-label="Work item queue"
      aria-busy={loading || undefined}
      wrapperClassName="desk:h-full desk:overflow-auto"
    >
      <THead className="sticky top-0 z-10 bg-card">
        <tr>
          <Th className="w-[38%] min-w-64">Work Item</Th>
          <Th className="hidden 2xl:table-cell">Type</Th>
          <Th>Status</Th>
          <Th className="w-44">Workflow Stage</Th>
          <Th className="text-right">Est. Cost</Th>
          <Th className="hidden 2xl:table-cell">Diff</Th>
          <Th className="text-right">Action</Th>
        </tr>
      </THead>
      <TBody>
        {!items &&
          Array.from({ length: 5 }, (_, i) => (
            <Tr key={`s${i}`}>
              {Array.from({ length: 7 }, (_, j) => (
                <Td key={j} className={j === 1 || j === 5 ? 'hidden 2xl:table-cell' : undefined}>
                  <Skeleton className={j === 0 ? 'h-4 w-56' : 'h-4 w-16'} />
                </Td>
              ))}
            </Tr>
          ))}
        <AnimatePresence initial={false}>
          {items?.map((item) => (
            <motion.tr
              key={item.key}
              layout="position"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={fast}
              className="border-b border-line transition-tone hover:bg-paper"
              data-key={item.key}
            >
              <Td>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-muted">{item.key}</span>
                    <LabelChip label={item.label} />
                    <PriorityBadge priority={item.priority} />
                  </div>
                  <Link
                    to={projectPath(repo, `items/${encodeURIComponent(item.key)}`) + range.search}
                    className="font-medium text-ink hover:underline hover:underline-offset-4"
                  >
                    {item.title}
                  </Link>
                </div>
              </Td>
              <Td className="hidden font-mono text-xs 2xl:table-cell">{typeLabel(item.type)}</Td>
              <Td>
                <div className="flex flex-col items-start gap-1">
                  <StatusBadge status={item.status} />
                  <ReasonLine item={item} />
                </div>
              </Td>
              <Td>
                <StageCell item={item} className="w-40" />
              </Td>
              <Td className="text-right">
                <CostText value={item.cost_usd} />
              </Td>
              <Td className="hidden 2xl:table-cell">
                <DiffText diff={item.diff} />
              </Td>
              <Td>
                <div className="flex items-center justify-end gap-1">
                  <PrimaryActionButton item={item} />
                  <RowMenu item={item} />
                </div>
              </Td>
            </motion.tr>
          ))}
        </AnimatePresence>
      </TBody>
    </Table>
  )
}
