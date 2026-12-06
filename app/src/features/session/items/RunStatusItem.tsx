import type { SessionItem } from '@/api/types'
import { Badge, Button, type BadgeVariant } from '@/ui'
import { useRetryRun } from '../api'

type RunStatus = Extract<SessionItem, { kind: 'run_status' }>

const STATE: Record<RunStatus['payload']['state'], { label: string; variant: BadgeVariant }> = {
  paused: { label: 'Paused', variant: 'attention' },
  failed: { label: 'Failed', variant: 'critical' },
  aborted: { label: 'Aborted', variant: 'neutral' },
  completed: { label: 'Completed', variant: 'positive' },
}

/**
 * Pauses that only wait for the person (their next message, or the handoff card already shown)
 * and a run's completion are not notable: the header state says so. Not shown in the thread.
 */
export function isQuietRunStatus(item: RunStatus): boolean {
  const { state, reason } = item.payload
  if (state === 'completed') return true
  return state === 'paused' && (reason === 'waiting for your message' || reason === 'waiting for the handoff decision')
}

/** A run's pause, failure or end, with Retry for a failed run (not when read-only). */
export function RunStatusItem({ repo, item, readOnly = false }: { repo: string; item: RunStatus; readOnly?: boolean }) {
  const retry = useRetryRun(repo)
  const { state, reason, error, retry: canRetry } = item.payload
  const { label, variant } = STATE[state]
  const note = error ?? reason
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-control border border-line bg-card px-3 py-2 text-sm">
      <Badge variant={variant}>{label}</Badge>
      {note && <span className="text-muted">{note}</span>}
      {!readOnly && state === 'failed' && canRetry && item.run_id && (
        <Button size="sm" variant="secondary" loading={retry.isPending} onClick={() => retry.mutate(item.run_id as string)}>
          Retry
        </Button>
      )}
    </div>
  )
}
