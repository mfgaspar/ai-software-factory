import type { WorkItem } from '@/api/types'
import { cn } from '@/lib/cn'
import { formatUsd } from '@/shell/format'
import { Badge, Progress, STATUS_META, Tip } from '@/ui'

/** `P0` in critical ink as text only (never a red fill); P1/P2 neutral outline. */
export function PriorityBadge({ priority }: { priority: WorkItem['priority'] }) {
  return (
    <Badge variant="outline" className={cn(priority === 'P0' && 'border-critical/40 text-critical-ink')}>
      <span className="sr-only">Priority </span>
      {priority}
    </Badge>
  )
}

export function LabelChip({ label }: { label: string }) {
  return (
    <Badge variant="neutral" className="font-medium">
      {label}
    </Badge>
  )
}

export const typeLabel = (t: WorkItem['type']) => (t === 'bug' ? 'Bug' : 'Feature')

/** Current step (mono) and the `n/N` bar. */
export function StageCell({ item, className }: { item: WorkItem; className?: string }) {
  const p = item.progress
  const step = item.current_step ?? (item.status === 'completed' ? 'done' : item.status === 'pending' ? 'queued' : '—')
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <div className="flex items-baseline justify-between gap-2 font-mono text-xs">
        <span className="truncate text-ink">{step}</span>
        {p && <span className="shrink-0 tabular-nums text-muted">{`${p.step}/${p.of}`}</span>}
      </div>
      <Progress
        hideLabel
        label={`Workflow stage of ${item.key}`}
        value={p ? p.step : 0}
        max={p?.of || 1}
        valueText={p ? `${p.step}/${p.of}` : undefined}
        tone={STATUS_META[item.status].progress}
      />
    </div>
  )
}

export function CostText({ value }: { value: number }) {
  return <span className="font-mono text-sm tabular-nums">{formatUsd(value)}</span>
}

/** `+85 −0 · 5 files`. */
export function DiffText({ diff }: { diff: WorkItem['diff'] }) {
  if (!diff.files && !diff.added && !diff.removed) return <span className="font-mono text-xs text-muted">—</span>
  return (
    <span className="font-mono text-xs whitespace-nowrap tabular-nums">
      <span className="text-positive-ink">+{diff.added}</span>{' '}
      <span className="text-critical-ink">−{diff.removed}</span>
      <span className="text-muted">{` · ${diff.files} file${diff.files === 1 ? '' : 's'}`}</span>
    </span>
  )
}

/** The reason line under a status ("paused by local", the abort reason, the failure). */
export function ReasonLine({ item, className }: { item: WorkItem; className?: string }) {
  const text = item.start_error ?? item.reason
  if (!text) return null
  return (
    // Clamped to two lines; the whole text is in the DOM for screen readers, the Tip shows it on hover.
    <Tip content={text}>
      <p className={cn('line-clamp-2 max-w-64 text-xs text-muted', className)}>{text}</p>
    </Tip>
  )
}
