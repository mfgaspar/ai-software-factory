import { useDashboard } from '@/api/queries'
import { cn } from '@/lib/cn'
import { Skeleton, Tip } from '@/ui'
import { useDateRange } from './dateRange'
import { formatUsd } from './format'

/** Total spend on the server for the top bar's window. */
export function Spend({ className }: { className?: string }) {
  const range = useDateRange()
  const dashboard = useDashboard(range.window)
  return (
    <Tip content={`Cost of the work done on this server, ${range.label.toLowerCase()}`}>
      <div className={cn('flex shrink-0 flex-col items-end leading-tight', className)} tabIndex={0}>
        <span className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">Total spend</span>
        {dashboard.data ? (
          <span className="font-mono text-sm font-bold tabular-nums" data-testid="total-spend">
            {formatUsd(dashboard.data.spend_usd)}
          </span>
        ) : (
          <Skeleton className="mt-0.5 h-4 w-14" />
        )}
      </div>
    </Tip>
  )
}
