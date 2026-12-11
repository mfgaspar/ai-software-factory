import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { Access } from '@/api/access'
import { useGateWorkItem, useRun, useWorkflow } from '@/api/queries'
import type { WorkItem } from '@/api/types'
import { gateChoiceLabel, gateChoices, gateOnReject } from '@/api/workItemActions'
import { Badge, Button, Dialog, DialogContent, DialogFooter, Field, Textarea, Tip, toast } from '@/ui'
import { gateKind } from '@/features/execution/gateKind'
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
  const workflow = useWorkflow(repo, item.workflow)
  const gate = useGateWorkItem(repo)
  const [note, setNote] = useState('')
  const [choice, setChoice] = useState<'approve' | 'reject' | null>(null)
  const waiting = run.data?.waiting
  const message = waiting?.message ?? (run.isPending ? null : item.reason)
  const stepId = waiting?.step_id ?? item.waiting_for?.step_id ?? 'clarify-gate'
  const choices = gateChoices(waiting?.options)
  // The step's real on_reject, from the workflow definition (no badge until it is known).
  const onReject = gateOnReject(workflow.data?.definition, stepId)
  const blocked = !approve.allowed
  const kind = gateKind(stepId)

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
