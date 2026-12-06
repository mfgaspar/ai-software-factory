import { useState } from 'react'
import { useCan } from '@/api/access'
import { ApiError } from '@/api/client'
import { useConsolidation, useMergeConsolidation, useValidateConsolidation } from '@/api/queries'
import { consolidationGate, isRunning } from '@/features/project-new/consolidation'
import { Badge, Button, Tip } from '@/ui'

/** The live Fidelity status: its gate (PASS, merged) and whether a run is in progress. */
function useFidelity(repo: string) {
  const status = useConsolidation(repo)
  const s = status.data
  const run = s?.active_run
  return {
    status: s,
    gate: consolidationGate(s),
    runActive: !!run && (isRunning(run.status) || run.status === 'paused'),
  }
}

/** Validate the documents again (permission-gated; not while a Fidelity run is in progress). */
function ValidateButton({ repo }: { repo: string }) {
  const { can } = useCan()
  const work = can('work', repo)
  const { status, runActive } = useFidelity(repo)
  const validate = useValidateConsolidation(repo)
  return (
    <Tip content={work.allowed ? (runActive ? 'Fidelity Consolidation is running' : undefined) : work.reason}>
      <Button
        size="sm"
        variant="secondary"
        disabled={!work.allowed || runActive || !status?.started}
        loading={validate.isPending}
        onClick={() => validate.mutate()}
      >
        Validate
      </Button>
    </Tip>
  )
}

/**
 * Validate when no closing card offers a next step (a verdict reached outside the session,
 * or none yet): shown only while there is no current PASS to merge.
 */
export function ValidateWhenNeeded({ repo }: { repo: string }) {
  const { status, gate } = useFidelity(repo)
  if (!status?.started || gate.passed) return null
  return <ValidateButton repo={repo} />
}

/**
 * The closing card's next step, as buttons: **Merge** the documents after a PASS, or
 * **Validate** them again once what failed is fixed. Merge also offers Validate when its PASS
 * is no longer current (the documents changed since), so a stale verdict is never a dead end.
 */
export function ClosingActions({ repo, nextStep }: { repo: string; nextStep: 'merge' | 'fix' }) {
  const { can } = useCan()
  const { status, gate } = useFidelity(repo)
  const merge = useMergeConsolidation(repo)
  const [pendingReason, setPendingReason] = useState<string | null>(null)

  if (nextStep === 'fix') return <ValidateButton repo={repo} />

  const approve = can('approve', repo)
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Tip
          content={approve.allowed
            ? (gate.merged ? 'Already merged' : !gate.passed ? 'Merge needs a current PASS verdict' : undefined)
            : approve.reason}
        >
          <Button
            size="sm"
            variant="primary"
            disabled={!approve.allowed || !gate.passed || gate.merged}
            loading={merge.isPending}
            onClick={() => {
              setPendingReason(null)
              merge.mutate(undefined, {
                onError: (err) => {
                  const body = err instanceof ApiError ? (err.body as { pending_reason?: string } | null) : null
                  setPendingReason(body?.pending_reason ?? (err instanceof ApiError ? err.detail : err.message))
                },
              })
            }}
          >
            Merge
          </Button>
        </Tip>
        {status?.started && !gate.passed && <ValidateButton repo={repo} />}
        {gate.merged && <Badge variant="positive">Merged</Badge>}
      </div>
      {pendingReason && (
        <p role="alert" className="font-mono text-xs text-critical-ink">
          Merge pending: {pendingReason}
        </p>
      )}
    </div>
  )
}
