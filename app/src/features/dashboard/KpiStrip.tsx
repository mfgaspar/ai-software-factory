import type { Dashboard } from '@/api/types'
import { cn } from '@/lib/cn'
import { Skeleton, STATUS_META, WORK_ITEM_STATUSES, type WorkItemStatus } from '@/ui'

const SHORT: Partial<Record<WorkItemStatus, string>> = { needs_attention: 'Needs Attn' }

/** Needs Attention and Buggy carry their tint, but only as a small chip (DESIGN.md: no floods). */
const CHIP: Partial<Record<WorkItemStatus, string>> = {
  needs_attention: 'bg-attention-tint text-attention-ink',
  buggy: 'bg-critical-surface text-critical-ink',
}

export interface KpiStripProps {
  counts: Dashboard['counts'] | undefined
  active: WorkItemStatus | undefined
  onSelect(status: WorkItemStatus | undefined): void
  /** Compact 3 × 2 grid with short labels (mobile). */
  compact?: boolean
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Six clickable status cards (3 × 2 below 1280 px so labels never truncate); clicking the active one clears the filter. */
export function KpiStrip({ counts, active, onSelect, compact = false }: KpiStripProps) {
  return (
    <div
      role="group"
      aria-label="Work items by status"
      className={cn('grid gap-2', compact ? 'grid-cols-3' : 'grid-cols-3 gap-3 xl:grid-cols-6')}
    >
      {WORK_ITEM_STATUSES.map((status) => {
        const c = counts?.[status]
        const pressed = active === status
        const label = compact ? (SHORT[status] ?? STATUS_META[status].label) : STATUS_META[status].label
        const chip = CHIP[status]
        return (
          <button
            key={status}
            type="button"
            aria-pressed={pressed}
            data-status={status}
            onClick={() => onSelect(pressed ? undefined : status)}
            className={cn(
              'relative flex min-w-0 flex-col items-start gap-1 rounded-sm border bg-card text-left transition-tone',
              compact ? 'min-h-[76px] p-3' : 'p-4',
              pressed ? 'border-ink' : 'border-line hover:border-line-strong',
            )}
          >
            <span className="flex w-full min-w-0 items-center gap-1.5">
              {chip && <span aria-hidden className={cn('size-2 shrink-0 rounded-[2px]', chip)} />}
              <span className="truncate font-mono text-caption font-semibold tracking-wider text-muted uppercase sm:text-xs">
                {label}
              </span>
            </span>
            {c ? (
              <>
                <span
                  className={cn(
                    'font-sans font-semibold tabular-nums leading-none',
                    compact ? 'text-heading' : 'text-display',
                  )}
                  data-testid={`kpi-${status}`}
                >
                  {c.total}
                </span>
                <span className="truncate font-mono text-caption text-muted tabular-nums sm:text-xs">
                  {compact ? (
                    <>
                      <span aria-hidden>{`${c.features}F · ${c.bugs}B`}</span>
                      <span className="sr-only">{`${plural(c.features, 'feature')} · ${plural(c.bugs, 'bug')}`}</span>
                    </>
                  ) : (
                    `${plural(c.features, 'feature')} · ${plural(c.bugs, 'bug')}`
                  )}
                </span>
              </>
            ) : (
              <>
                <Skeleton className={cn(compact ? 'h-6 w-8' : 'h-9 w-12')} />
                <Skeleton className="h-3 w-24 max-w-full" />
              </>
            )}
            {pressed && <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-ink" />}
          </button>
        )
      })}
    </div>
  )
}
