import { useState } from 'react'
import { useCan } from '@/api/access'
import { ApiError } from '@/api/client'
import {
  useClarity,
  useMergeClarity,
  useValidateClarity,
} from '@/api/queries'
import type { ClarityStatus } from '@/api/types'
import { cn } from '@/lib/cn'
import {
  Badge,
  Button,
  Panel,
  Skeleton,
  StatusBadge,
  Tip,
} from '@/ui'
import { clarityGate, docMeta, isRunning } from './clarity'

/** Clarity's verdict and permission-gated validation and merge controls. */
export function ClarityPanel({
  repo,
  title = 'Fidelity',
  showDocuments = true,
  className,
  bodyClassName,
}: {
  repo: string
  title?: string
  showDocuments?: boolean
  className?: string
  bodyClassName?: string
}) {
  const { can } = useCan()
  const status = useClarity(repo)
  const s = status.data
  const run = s?.active_run ?? null
  const work = can('work', repo)
  const approve = can('approve', repo)
  const validate = useValidateClarity(repo)
  const merge = useMergeClarity(repo)
  const [pendingReason, setPendingReason] = useState<string | null>(null)
  const gate = clarityGate(s)

  const runActive = !!run && (isRunning(run.status) || run.status === 'paused')

  return (
    <Panel
      title={title}
      className={cn('flex flex-col', className)}
      bodyClassName={cn('flex flex-col gap-5', bodyClassName)}
      actions={run ? <StatusBadge status={run.status} /> : s?.started ? <Badge variant="neutral">Idle</Badge> : <Badge variant="neutral">Not started</Badge>}
    >
      {status.isPending ? (
        <Skeleton className="h-40" />
      ) : !s ? (
        <p className="font-mono text-sm text-critical-ink">Can’t load the Fidelity status.</p>
      ) : (
        <>
          {run && (
            <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
              Run <span className="text-ink">{run.id}</span> · {
                run.workflow_id === 'clarity-validate'
                  ? 'Fidelity validation'
                  : run.workflow_id === 'clarity'
                    ? 'Fidelity'
                    : run.workflow_id
              }
              {run.current_step_id ? ` · at ${run.current_step_id}` : ''}
            </p>
          )}
          {run?.workflow_id === 'brainstorm' && run.status !== 'completed' && run.status !== 'aborted' && (
            <p className="rounded-sm border border-line bg-paper p-3 text-sm text-muted">
              The brainstorm is in progress. Fidelity can start once it ends (approve the design summary, or abort it).
            </p>
          )}
          {showDocuments && <Documents status={s} />}
          <Verdict status={s} />
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Tip content={work.allowed ? (runActive ? 'A Fidelity run is in progress' : undefined) : work.reason}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!work.allowed || runActive || !s.started}
                  loading={validate.isPending}
                  onClick={() => validate.mutate()}
                >
                  Validate
                </Button>
              </Tip>
              <Tip content={approve.allowed ? (gate.merged ? 'Already merged' : !gate.passed ? 'Merge needs a current PASS verdict' : undefined) : approve.reason}>
                <Button
                  size="sm"
                  variant="secondary"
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
        </>
      )}
    </Panel>
  )
}
function Documents({ status }: { status: ClarityStatus }) {
  const docs = Object.entries(status.documents)
  const running = isRunning(status.active_run?.status)
  const ready = docs.filter(([, st]) => docMeta(st).ready).length
  return (
    <section aria-labelledby="clarity-docs" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="clarity-docs" className="font-mono text-xs font-semibold tracking-wider uppercase">
          Documents
        </h3>
        <span className="font-mono text-xs tabular-nums" data-testid="docs-counter">
          {ready}/{docs.length} ready
        </span>
      </div>
      {docs.length === 0 ? (
        <p className="text-sm text-muted">No documents yet: Fidelity drafts them when it runs.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-sm border border-line">
          {docs.map(([path, st]) => {
            const meta = docMeta(st, running)
            return (
              <li key={path} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="truncate font-mono text-xs">{path}</span>
                <Tip content={st === meta.label.toLowerCase() ? undefined : st}>
                  <Badge variant={meta.variant}>{meta.label}</Badge>
                </Tip>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Verdict({ status }: { status: ClarityStatus }) {
  const v = status.verdict
  return (
    <section aria-label="Verdict" className="flex flex-wrap items-center gap-2">
      <h3 className="font-mono text-xs font-semibold tracking-wider uppercase">Verdict</h3>
      {!v ? (
        <Badge variant="neutral">None yet</Badge>
      ) : (
        <>
          <Badge variant={v.result === 'PASS' ? 'positive' : 'critical'}>{v.result}</Badge>
          {v.result !== 'PASS' && <span className="font-mono text-xs">{v.incomplete} incomplete</span>}
          <span className="font-mono text-xs text-muted">{v.current ? 'current' : 'out of date: validate again'}</span>
        </>
      )}
      {status.questions.pending > 0 && (
        <Badge variant="attention" className="ml-auto">
          {status.questions.pending} question{status.questions.pending === 1 ? '' : 's'} pending
        </Badge>
      )}
    </section>
  )
}
