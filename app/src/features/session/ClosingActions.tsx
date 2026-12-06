import { useState } from 'react'
import { useCan } from '@/api/access'
import { ApiError } from '@/api/client'
import { useClarity, useMergeClarity, useValidateClarity } from '@/api/queries'
import { clarityGate, isRunning } from '@/features/project-new/clarity'
import { Badge, Button, Tip } from '@/ui'

/**
 * The closing card's next step, as a button: **Merge** the documents after a PASS, or
 * **Validate** them again once what failed is fixed. Each is permission-gated and follows
 * the live Fidelity status (already merged, a run in progress).
 */
export function ClosingActions({ repo, nextStep }: { repo: string; nextStep: 'merge' | 'fix' }) {
  const { can } = useCan()
  const status = useClarity(repo)
  const validate = useValidateClarity(repo)
  const merge = useMergeClarity(repo)
  const [pendingReason, setPendingReason] = useState<string | null>(null)
  const s = status.data
  const gate = clarityGate(s)
  const run = s?.active_run
  const runActive = !!run && (isRunning(run.status) || run.status === 'paused')

  if (nextStep === 'fix') {
    const work = can('work', repo)
    return (
      <Tip content={work.allowed ? (runActive ? 'Fidelity Review is running' : undefined) : work.reason}>
        <Button
          size="sm"
          variant="secondary"
          disabled={!work.allowed || runActive || !s?.started}
          loading={validate.isPending}
          onClick={() => validate.mutate()}
        >
          Validate
        </Button>
      </Tip>
    )
  }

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
