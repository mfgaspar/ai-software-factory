import { Badge, StatusBadge } from '@/ui'
import type { Execution } from './useExecution'

/** Run order belongs to the work item; details are fetched only for the selected run. */
export function RunHistory({ x }: { x: Execution }) {
  const run = x.run.data
  const verification = run?.status === 'completed' || run?.status === 'failed'
    ? (run.verification === undefined ? run.outputs?.verification : run.verification)
    : null
  const verified = typeof verification === 'object' && verification !== null
    && 'outcome' in verification && verification.outcome === 'verified'
  const buggy = typeof verification === 'object' && verification !== null
    && 'outcome' in verification && verification.outcome === 'buggy'
  const blocked = buggy && 'blocked' in verification && verification.blocked === true
  const legacyNoMatch = verified && (run?.workflow_id === 'automated' || run?.workflow_id === 'automated-retry')
    && run.steps.some((step) =>
      (step.step_id === 'open-tasks' || step.step_id === 'remaining-tasks')
      && step.status === 'failed' && step.error === 'exit code 1',
    )
  if (x.runIds.length < 2 && !legacyNoMatch) return null

  return (
    <nav aria-label="Run history" className="flex flex-wrap items-center gap-3 rounded-sm border border-line bg-card px-4 py-3">
      <span className="font-mono text-xs font-bold uppercase text-muted">Run history</span>
      <div className="flex max-w-full gap-2 overflow-x-auto">
        {x.runIds.map((id, index) => (
          <button
            key={id}
            type="button"
            aria-pressed={x.runId === id}
            onClick={() => x.selectRun(id)}
            className="shrink-0 rounded-control border border-line-strong px-3 py-1.5 font-mono text-xs hover:bg-paper-2 aria-pressed:border-ink aria-pressed:bg-paper-2 aria-pressed:font-bold"
          >
            Run {index + 1}{id === x.latestRunId ? ' (latest)' : ''}
          </button>
        ))}
      </div>
      {run && (
        <div className="flex items-center gap-2 font-mono text-xs">
          <span className="text-muted">{verified || buggy ? 'Verification' : 'Execution'}</span>
          {verified ? (
            <Badge variant="positive" data-status="verified">Verified</Badge>
          ) : (
            <StatusBadge status={buggy ? (blocked ? 'blocked' : 'buggy') : run.status} />
          )}
          <span>{run.workflow_id}</span>
        </div>
      )}
      {x.runId !== x.latestRunId && (
        <span className="font-mono text-xs text-muted">Actions use the latest run. Switch to it for gate review.</span>
      )}
      {legacyNoMatch && (
        <p role="note" className="w-full border-t border-line pt-2 text-xs text-muted">
          This older workflow recorded a task scan as failed when grep found no unchecked tasks (exit 1);
          the final verification is verified. No tasks remain.
        </p>
      )}
    </nav>
  )
}
