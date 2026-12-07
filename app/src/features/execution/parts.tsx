import type { ReactNode } from 'react'
import type { Diff, WorkItem } from '@/api/types'
import { tourTarget } from '@/features/advisory/tour/target'
import { cn } from '@/lib/cn'

export function Metric({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">{label}</span>
      <span className="font-mono text-heading font-bold tabular-nums">{children}</span>
    </div>
  )
}

export function DiffValue({ diff }: { diff: Diff | undefined }) {
  if (!diff) return <span className="text-muted">—</span>
  return (
    <>
      <span className="text-positive-ink">+{diff.added}</span>{' '}
      <span className="text-critical-ink">−{diff.removed}</span>{' '}
      <span className="ml-2 text-sm text-muted">{diff.files} files</span>
    </>
  )
}

export function BranchChip({ item }: { item: WorkItem }) {
  if (!item.branch) return null
  return (
    <span className="inline-flex max-w-full items-center overflow-hidden rounded-control border border-line-strong font-mono text-xs">
      <span className="bg-paper-2 px-1.5 py-0.5 font-bold">{item.label}</span>
      <span className="truncate px-1.5 py-0.5">{item.branch}</span>
    </span>
  )
}

/** Why the item is where it is: failed error, paused by, aborted reason, start error. */
export function reasonOf(item: WorkItem): { title: string; text: string; tone: 'critical' | 'attention' | 'neutral' } | null {
  if (item.start_error) return { title: "Couldn't start", text: item.start_error, tone: 'critical' }
  if (item.abort_reason)
    return { title: `Aborted${item.aborted_by ? ` by ${item.aborted_by}` : ''}`, text: item.abort_reason, tone: 'neutral' }
  if (!item.reason) return null
  if (item.status === 'blocked') return { title: 'Verification blocked', text: item.reason, tone: 'attention' }
  if (item.status === 'buggy') return { title: 'Failed', text: item.reason, tone: 'critical' }
  if (item.status === 'needs_attention')
    return { title: item.waiting_for ? 'Waiting' : 'Failed', text: item.reason, tone: item.waiting_for ? 'attention' : 'critical' }
  if (item.status === 'stopped') return { title: 'Stopped', text: item.reason, tone: 'neutral' }
  return { title: 'Note', text: item.reason, tone: 'neutral' }
}

const TONE = {
  critical: 'border-critical bg-critical-surface text-critical-ink',
  attention: 'border-attention-ink bg-attention-tint text-attention-ink',
  neutral: 'border-line-strong bg-neutral-tint text-ink',
}

export function ReasonCallout({ item, className }: { item: WorkItem; className?: string }) {
  const r = reasonOf(item)
  if (!r) return null
  return (
    <div role="status" className={cn('rounded-sm border-l-4 px-4 py-3', TONE[r.tone], className)} {...tourTarget('reason')}>
      <p className="font-mono text-xs font-bold uppercase">{r.title}</p>
      <p className="mt-0.5 text-sm break-words">{r.text}</p>
      {item.status === 'blocked' && item.verification?.tasks && (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {item.verification.tasks.map((task, index) => (
            <li key={task.id ?? index}>
              {task.id && <strong>{task.id}: </strong>}
              {task.reason} {task.next_action && <>Next: {task.next_action}</>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
