import { motion, useReducedMotion } from 'motion/react'
import { Badge, type BadgeVariant } from './Badge'

/** Work item statuses, exactly as the server names them. */
export type WorkItemStatus = 'pending' | 'started' | 'stopped' | 'needs_attention' | 'completed' | 'buggy'
/** Run states (a run's own status). */
export type RunState = 'created' | 'running' | 'paused' | 'needs_attention' | 'completed' | 'failed' | 'aborted' | 'skipped'
export type Status = WorkItemStatus | RunState

interface StatusMeta {
  label: string
  variant: BadgeVariant
  /** Dot pulses for things that are in motion right now. */
  live?: boolean
}

export const STATUS_META: Record<Status, StatusMeta> = {
  pending: { label: 'Pending', variant: 'neutral' },
  started: { label: 'Started', variant: 'info', live: true },
  stopped: { label: 'Stopped', variant: 'neutral' },
  needs_attention: { label: 'Needs Attention', variant: 'attention' },
  completed: { label: 'Completed', variant: 'positive' },
  buggy: { label: 'Buggy', variant: 'critical' },
  created: { label: 'Created', variant: 'neutral' },
  running: { label: 'Running', variant: 'info', live: true },
  paused: { label: 'Paused', variant: 'neutral' },
  failed: { label: 'Failed', variant: 'critical' },
  aborted: { label: 'Aborted', variant: 'neutral' },
  skipped: { label: 'Skipped', variant: 'neutral' },
}

/** The six work item statuses in dashboard order. */
export const WORK_ITEM_STATUSES: WorkItemStatus[] = [
  'pending',
  'started',
  'stopped',
  'needs_attention',
  'completed',
  'buggy',
]

export function statusLabel(status: string): string {
  return STATUS_META[status as Status]?.label ?? status
}

export interface StatusBadgeProps {
  /** A work item status or run state. Unknown strings render as a neutral badge. */
  status: Status | (string & {})
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const meta: StatusMeta = STATUS_META[status as Status] ?? { label: status, variant: 'neutral' }
  const reduce = useReducedMotion()
  const pulse = meta.live && !reduce
  return (
    <Badge variant={meta.variant} className={className} data-status={status}>
      <motion.span
        aria-hidden
        className="size-1.5 shrink-0 rounded-[1px] bg-current"
        animate={pulse ? { opacity: [1, 0.3, 1] } : undefined}
        transition={pulse ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' } : undefined}
      />
      {meta.label}
    </Badge>
  )
}
