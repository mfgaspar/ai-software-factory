import { useState, type FormEvent } from 'react'
import { useAbortWorkItem, useCompleteWorkItem, useDeleteWorkItem } from '@/api/queries'
import type { WorkItem } from '@/api/types'
import { Button, Dialog, DialogClose, DialogContent, DialogFooter, Field, Textarea, toast } from '@/ui'
import { useLatest } from './useLatest'

/*
 * The work item confirmations both the dashboard and the execution screen open: Abort… (a
 * reason is required) and Delete… (pending items only). Controlled by `item`: null is closed.
 */

interface Props {
  repo: string
  item: WorkItem | null
  onOpenChange(open: boolean): void
}

/** Abort… : a reason is required (it's recorded on the item and in the audit). */
export function AbortDialog({ repo, item, onOpenChange }: Props) {
  const shown = useLatest(item)
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      {shown && <AbortBody key={shown.key} repo={repo} item={shown} onDone={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function AbortBody({ repo, item, onDone }: { repo: string; item: WorkItem; onDone(): void }) {
  const abort = useAbortWorkItem(repo)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const missing = !reason.trim()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (missing) return
    abort.mutate(
      { key: item.key, reason: reason.trim() },
      {
        onSuccess: () => {
          toast({ title: `${item.key} aborted`, variant: 'success', duration: 3000 })
          onDone()
        },
      },
    )
  }

  return (
    <DialogContent
      size="sm"
      title={`Abort ${item.key}?`}
      description={`The run stops for good and “${item.title}” moves to Stopped. Say why for the audit.`}
    >
      <form onSubmit={submit} noValidate>
        <Field label="Reason" required error={tried && missing ? 'Give a reason to abort' : undefined}>
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why stop this work item?" />
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button size="sm" variant="tertiary">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" size="sm" variant="danger" loading={abort.isPending}>
            Abort {item.key}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Mark a blocked item completed without changing its verification evidence. */
export function MarkCompletedDialog({ repo, item, onOpenChange }: Props) {
  const shown = useLatest(item)
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      {shown && <MarkCompletedBody key={shown.key} repo={repo} item={shown} onDone={() => onOpenChange(false)} />}
    </Dialog>
  )
}

function MarkCompletedBody({ repo, item, onDone }: { repo: string; item: WorkItem; onDone(): void }) {
  const complete = useCompleteWorkItem(repo)
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const missing = !reason.trim()

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTried(true)
    if (missing) return
    complete.mutate(
      { key: item.key, reason: reason.trim() },
      {
        onSuccess: () => {
          toast({ title: `${item.key} marked completed`, variant: 'success', duration: 3000 })
          onDone()
        },
      },
    )
  }

  return (
    <DialogContent
      size="sm"
      title={`Mark ${item.key} completed?`}
      description={`“${item.title}” will be marked Completed without changing its blocked verification report. Say why for the audit.`}
    >
      <form onSubmit={submit} noValidate>
        <Field label="Reason" required error={tried && missing ? 'Give a reason to complete' : undefined}>
          <Textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why close this blocked work item?"
          />
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button size="sm" variant="tertiary">
              Cancel
            </Button>
          </DialogClose>
          <Button type="submit" size="sm" variant="primary" loading={complete.isPending}>
            Mark Completed
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Delete… (pending items only): confirm first, it can't be undone. */
export function DeleteDialog({ repo, item, onOpenChange, onDeleted }: Props & { onDeleted?(): void }) {
  const shown = useLatest(item)
  return (
    <Dialog open={!!item} onOpenChange={onOpenChange}>
      {shown && (
        <DeleteBody
          key={shown.key}
          repo={repo}
          item={shown}
          onDone={() => {
            onOpenChange(false)
            onDeleted?.()
          }}
        />
      )}
    </Dialog>
  )
}

function DeleteBody({ repo, item, onDone }: { repo: string; item: WorkItem; onDone(): void }) {
  const del = useDeleteWorkItem(repo)
  return (
    <DialogContent
      size="sm"
      title={`Delete ${item.key}?`}
      description={`“${item.title}” is removed from the queue. This can't be undone.`}
    >
      <DialogFooter>
        <DialogClose asChild>
          <Button size="sm" variant="tertiary">
            Cancel
          </Button>
        </DialogClose>
        <Button
          size="sm"
          variant="danger"
          loading={del.isPending}
          onClick={() =>
            del.mutate(item.key, {
              onSuccess: () => {
                toast({ title: `${item.key} deleted`, variant: 'success', duration: 3000 })
                onDone()
              },
            })
          }
        >
          Delete {item.key}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
