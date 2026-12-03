import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import type { Dashboard } from '@/api/types'
import { cn } from '@/lib/cn'
import { Skeleton, STATUS_META, WORK_ITEM_STATUSES, type WorkItemStatus } from '@/ui'

export interface KpiStripProps {
  counts: Dashboard['counts'] | undefined
  active: WorkItemStatus | undefined
  onSelect(status: WorkItemStatus | undefined): void
  /** Compact 3 × 2 grid (mobile): smaller numbers, `nF · nB` counts. */
  compact?: boolean
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * Six status cards on a Radix ToggleGroup (single choice, arrow keys move between them; 3 × 2
 * below 1280 px so labels never truncate). Clicking the active one clears the filter.
 */
export function KpiStrip({ counts, active, onSelect, compact = false }: KpiStripProps) {
  return (
    <ToggleGroupPrimitive.Root
      type="single"
      aria-label="Work items by status"
      value={active ?? ''}
      onValueChange={(v) => onSelect(v ? (v as WorkItemStatus) : undefined)}
      className={cn('grid gap-2', compact ? 'grid-cols-3' : 'grid-cols-3 gap-3 xl:grid-cols-6')}
    >
      {WORK_ITEM_STATUSES.map((status) => {
        const c = counts?.[status]
        const pressed = active === status
        const label = STATUS_META[status].label
        const emphasize = status === 'needs_attention'
        // Needs Attention and Buggy carry their tint, but only as a small chip (DESIGN.md: no floods).
        const chip = STATUS_META[status].chip
        return (
          <ToggleGroupPrimitive.Item
            key={status}
            value={status}
            data-status={status}
            className={cn(
              'relative flex min-w-0 flex-col items-start gap-1 rounded-sm border bg-card text-left transition-tone',
              compact ? 'min-h-[76px] p-3' : 'p-4',
              pressed ? 'border-ink' : 'border-line hover:border-line-strong',
              emphasize && 'border-attention-ink',
            )}
          >
            <span className={cn('flex w-full min-w-0 gap-1.5', compact ? 'items-start' : 'items-center')}>
              {chip && <span aria-hidden className={cn('size-2 shrink-0 rounded-[2px]', chip)} />}
              {/* Compact cards wrap the label ("Needs / Attention") rather than shorten it. */}
              <span
                className={cn(
                  'font-mono text-caption font-semibold tracking-wider text-muted uppercase sm:text-xs',
                  compact ? 'leading-tight break-words' : 'truncate',
                  emphasize && 'font-bold text-attention-ink',
                )}
              >
                {label}
              </span>
            </span>
            {c ? (
              <>
                <span
                  className={cn(
                    'font-sans font-semibold tabular-nums leading-none',
                    compact ? 'text-heading' : 'text-display',
                    emphasize && 'text-attention-ink',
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
          </ToggleGroupPrimitive.Item>
        )
      })}
    </ToggleGroupPrimitive.Root>
  )
}
