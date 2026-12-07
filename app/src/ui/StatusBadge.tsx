import { motion, useReducedMotion } from 'motion/react'
import { Badge, type BadgeVariant } from './Badge'

/** Work item statuses, exactly as the server names them. */
export type WorkItemStatus = 'pending' | 'queued' | 'started' | 'stopped' | 'needs_attention' | 'completed' | 'blocked' | 'buggy'
export type QueueStatus = WorkItemStatus | 'archived'
/** Run states (a run's own status). */
export type RunState = 'created' | 'running' | 'paused' | 'needs_attention' | 'completed' | 'failed' | 'aborted' | 'skipped'
export type Status = QueueStatus | RunState

interface StatusMeta {
  label: string
  variant: BadgeVariant
  /** Dot pulses for things that are in motion right now. */
  live?: boolean
  /** The small tint square on a dashboard KPI card (only the two that call for attention). */
  chip?: string
  /** Fill of a progress bar for an item in this status. */
  progress: ProgressTone
  /** The square marking a step on the mobile timeline. */
  marker: string
}

/** Progress bar fills (ui/Progress `tone`). */
export type ProgressTone = 'ink' | 'positive' | 'critical'

/** Every status's label and colours, in one map: the badge, KPI chip, progress bar and timeline read it. */
export const STATUS_META: Record<Status, StatusMeta> = {
  pending: { label: 'Pending', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  queued: { label: 'Queued', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  started: { label: 'Running', variant: 'info', live: true, progress: 'ink', marker: 'bg-line-strong' },
  stopped: { label: 'Stopped', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  needs_attention: {
    label: 'Needs Attention',
    variant: 'attention',
    chip: 'bg-attention-tint text-attention-ink',
    progress: 'ink',
    marker: 'bg-line-strong',
  },
  completed: { label: 'Completed', variant: 'positive', progress: 'positive', marker: 'bg-ink' },
  blocked: {
    label: 'Blocked',
    variant: 'attention',
    chip: 'bg-attention-tint text-attention-ink',
    progress: 'ink',
    marker: 'bg-line-strong',
  },
  buggy: {
    label: 'Buggy',
    variant: 'critical',
    chip: 'bg-critical-surface text-critical-ink',
    progress: 'critical',
    marker: 'bg-critical',
  },
  archived: { label: 'Archived', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  created: { label: 'Created', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  running: { label: 'Running', variant: 'info', live: true, progress: 'ink', marker: 'bg-line-strong' },
  paused: { label: 'Paused', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  failed: { label: 'Failed', variant: 'critical', progress: 'critical', marker: 'bg-critical' },
  aborted: { label: 'Aborted', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
  skipped: { label: 'Skipped', variant: 'neutral', progress: 'ink', marker: 'bg-line-strong' },
}

/** Work item statuses in dashboard order. */
export const WORK_ITEM_STATUSES: WorkItemStatus[] = [
  'pending',
  'queued',
  'started',
  'stopped',
  'needs_attention',
  'completed',
  'blocked',
  'buggy',
]
export const QUEUE_STATUSES: QueueStatus[] = [...WORK_ITEM_STATUSES, 'archived']

export function statusLabel(status: string): string {
  return STATUS_META[status as Status]?.label ?? status
}

export interface StatusBadgeProps {
  /** A work item status or run state. Unknown strings render as a neutral badge. */
  status: Status | (string & {})
  className?: string
}

export function StatusBadge({ status, className }: StatusBadgeProps) {
  const meta: StatusMeta = STATUS_META[status as Status] ?? { ...STATUS_META.pending, label: status }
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
