import { ChevronDownIcon, ChevronUpIcon } from '@radix-ui/react-icons'
import { useId, useState } from 'react'
import { errorMessage } from '@/api/client'
import { useRepoSpend } from '@/api/queries'
import type { ProjectSpend } from '@/api/types'
import { cn } from '@/lib/cn'
import type { DateRange } from '@/shell/dateRange'
import { formatUsd } from '@/shell/format'
import { IconButton } from '@/ui'

const categories: { label: string; key: keyof Omit<ProjectSpend, 'spend_usd'> }[] = [
  { label: 'Brainstorming', key: 'brainstorming_usd' },
  { label: 'Fidelity consolidation', key: 'consolidation_usd' },
  { label: 'Work items', key: 'work_items_usd' },
  { label: 'Other project activity', key: 'other_usd' },
]

export function SpendBreakdown({ repo, range, spend }: { repo: string; range: DateRange; spend: number }) {
  const [expanded, setExpanded] = useState(false)
  const detailsId = useId()
  const breakdown = useRepoSpend(repo, range.window, expanded)

  return (
    <section
      aria-label="Project spend"
      className={cn(
        'w-64 max-w-full rounded-sm border border-line bg-card',
        expanded ? 'p-3' : 'flex min-h-11 flex-col justify-center px-2 py-1',
      )}
    >
      <div className={cn('flex w-full items-center justify-between gap-2', expanded && 'border-b border-line pb-2')}>
        <h2 className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">
          Spend · {range.label}
        </h2>
        <div className="flex shrink-0 items-center gap-1">
          <span className="font-mono text-base font-bold tabular-nums" data-testid="repo-spend">
            {formatUsd(spend)}
          </span>
          <IconButton
            size="sm"
            variant="ghost"
            aria-label={`${expanded ? 'Collapse' : 'Expand'} spend breakdown`}
            aria-expanded={expanded}
            aria-controls={detailsId}
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />}
          </IconButton>
        </div>
      </div>
      <div id={detailsId} hidden={!expanded}>
        {breakdown.isPending ? (
          <p role="status" className="mt-2 text-sm text-muted">Loading spend breakdown…</p>
        ) : breakdown.isError ? (
          <p role="alert" className="mt-2 text-sm text-critical-ink">
            Couldn't load spend breakdown: {errorMessage(breakdown.error)}
          </p>
        ) : (
          <dl className="mt-2 flex flex-col gap-1 font-mono text-xs">
            {categories.filter(({ key }) => key !== 'other_usd' || breakdown.data.other_usd !== 0).map(({ label, key }) => (
              <div key={key} className="flex justify-between gap-3">
                <dt>{label}</dt>
                <dd className="font-semibold tabular-nums">{formatUsd(breakdown.data[key])}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </section>
  )
}
