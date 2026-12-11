import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Access } from '@/api/access'
import { useChanges, useGateWorkItem, useRun, useRunEventLog, useWorkflow } from '@/api/queries'
import type { StepChanges, WorkItem } from '@/api/types'
import { gateChoiceLabel, gateChoices } from '@/api/workItemActions'
import { Badge, Button, Dialog, DialogContent, DialogFooter, Field, Textarea, Tip, toast } from '@/ui'
import { buildPipeline } from '@/features/execution/pipeline'
import { GateReviewDetails, gateContext } from '@/features/execution/GateReviewDetails'
import { useLatest } from '@/features/work-items/useLatest'

/** Quick clarify-gate review (screen 3's "Review Plan"): gate message, optional note, decide. */
export function GateDialog({
  repo,
  item,
  approve,
  itemHref,
  onOpenChange,
}: {
  repo: string
  item: WorkItem | null
  approve: Access
  itemHref(key: string): string
  onOpenChange(open: boolean): void
}) {
  // Keep showing the last item while the dialog animates out.
  const shown = useLatest(item)
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      {shown && (
        <GateBody key={shown.key} repo={repo} item={shown} approve={approve} itemHref={itemHref} onDone={() => onOpenChange(false)} />
      )}
    </Dialog>
  )
}

function GateBody({
  repo,
  item,
  approve,
  itemHref,
  onDone,
}: {
  repo: string
  item: WorkItem
  approve: Access
  itemHref(key: string): string
  onDone(): void
}) {
  const run = useRun(item.run_id)
  const workflow = useWorkflow(repo, run.data?.workflow_id ?? item.workflow)
  const eventLog = useRunEventLog(item.run_id ?? undefined, { enabled: !!run.data })
  const changes = useChanges(item.run_id ?? undefined)
  const gate = useGateWorkItem(repo)
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'approve' | 'reject' | null>(null)
  const waiting = run.data?.waiting
  const groups = useMemo(
    () => buildPipeline(workflow.data?.definition, run.data?.steps ?? [], run.data?.status === 'completed'),
    [workflow.data?.definition, run.data?.steps, run.data?.status],
  )
  const changesByExec = useMemo(() => {
    const byExec = new Map<string, StepChanges>()
    for (const step of changes.data?.steps ?? []) byExec.set(step.exec_id, step)
    return byExec
  }, [changes.data])
  const events = useMemo(() => eventLog.data ?? [], [eventLog.data])
  const ctx = useMemo(
    () => gateContext(item, waiting, groups, events, changesByExec, workflow.data?.definition, {
      eventsLoading: eventLog.isPending && !run.error,
      eventsError: run.error ?? eventLog.error,
      changesLoading: changes.isPending,
      changesError: changes.error,
    }),
    [
      item, waiting, groups, events, changesByExec, workflow.data?.definition,
      eventLog.isPending, eventLog.error, run.error, changes.isPending, changes.error,
    ],
  )
  const message = ctx.message ?? (run.isPending ? null : item.reason)
  const stepId = ctx.stepId ?? 'clarify-gate'
  const choices = gateChoices(ctx.options)
  const onReject = ctx.onReject
  const blocked = !approve.allowed
  const kind = ctx.kind

  const decide = (which: 'approve' | 'reject') => {
    const choice = choices[which]
    if (!choice) return
    setChoice(which)
    gate.mutate(
      { key: item.key, choice, note: note.trim() || undefined },
      {
        onSuccess: () => {
          toast({
            title: which === 'approve' ? `${item.key} approved` : `${item.key} rejected`,
            variant: 'success',
            duration: 3000,
          })
          onDone()
        },
      },
    )
  }

  return (
    <DialogContent
      title={`Review plan · ${item.key}`}
      description={message ?? 'Loading the gate message…'}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm font-medium text-ink">{item.title}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{stepId}</Badge>
          <Badge variant="neutral">{kind.title}</Badge>
          {onReject && <Badge variant="neutral">on_reject: {onReject}</Badge>}
          <Link
            to={itemHref(item.key)}
            onClick={onDone}
            className="ml-auto font-mono text-xs font-semibold text-ink underline underline-offset-4 hover:text-muted"
          >
            Open full review →
          </Link>
        </div>
        <GateReviewDetails ctx={ctx} repo={repo} itemKey={item.key} />
        <Field label="Note (optional)">
          <Textarea
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={kind.noteLabel}
            disabled={blocked}
          />
        </Field>
      </div>
      <DialogFooter>
        {choices.reject && (
          <Tip content={blocked ? (approve.reason ?? undefined) : undefined}>
            <Button
              variant="danger"
              size="sm"
              disabled={blocked || (gate.isPending && choice !== 'reject')}
              loading={gate.isPending && choice === 'reject'}
              onClick={() => decide('reject')}
            >
              {gateChoiceLabel(choices.reject)}
            </Button>
          </Tip>
        )}
        <Tip content={blocked ? (approve.reason ?? undefined) : undefined}>
          <Button
            variant="primary"
            size="sm"
            disabled={blocked || (gate.isPending && choice !== 'approve')}
            loading={gate.isPending && choice === 'approve'}
            onClick={() => decide('approve')}
          >
            {gateChoiceLabel(choices.approve)}
          </Button>
        </Tip>
      </DialogFooter>
      {blocked && approve.reason && <p className="mt-3 text-right font-mono text-xs text-muted">{approve.reason}</p>}
    </DialogContent>
  )
}
