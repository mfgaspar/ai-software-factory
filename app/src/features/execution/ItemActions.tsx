import { useState } from 'react'
import { useCan } from '@/api/access'
import {
  useAbortWorkItem,
  usePauseWorkItem,
  useResumeWorkItem,
  useRetryWorkItem,
  useStartWorkItem,
} from '@/api/queries'
import type { RunDetail, WorkItem } from '@/api/types'
import { Button, Dialog, DialogClose, DialogContent, DialogFooter, Field, Textarea, Tip, toast } from '@/ui'

/** Which lifecycle actions apply to the item now (pure: tested through the screen). */
export function availableActions(item: WorkItem, run: RunDetail | undefined) {
  const pausedByPerson =
    item.status === 'stopped' && (!!run?.paused_by || (item.reason ?? '').startsWith('paused by'))
  const failedAttention = item.status === 'needs_attention' && !item.waiting_for
  return {
    start: item.status === 'pending',
    pause: item.status === 'started',
    resume: pausedByPerson,
    retry: item.status === 'buggy' || failedAttention,
    retryLabel: item.status === 'buggy' ? 'Relaunch' : 'Retry',
    abort: item.status === 'started' || item.status === 'stopped' || item.status === 'needs_attention',
  }
}

/** Start / Pause / Resume / Retry and Abort… (reason required), role-gated. One primary. */
export function ItemActions({
  repo,
  item,
  run,
  extra,
  size = 'sm',
}: {
  repo: string
  item: WorkItem
  run: RunDetail | undefined
  /** Trailing controls (View Traceability JSON). */
  extra?: React.ReactNode
  size?: 'sm' | 'md'
}) {
  const { can } = useCan()
  const work = can('work', repo)
  const a = availableActions(item, run)
  const start = useStartWorkItem(repo)
  const pause = usePauseWorkItem(repo)
  const resume = useResumeWorkItem(repo)
  const retry = useRetryWorkItem(repo)
  const disabled = !work.allowed
  const tip = work.reason ?? undefined

  const act = (m: typeof start, done: string) =>
    m.mutate(item.key, { onSuccess: () => toast({ title: done, description: item.key, variant: 'success' }) })

  return (
    <div className="flex flex-wrap items-center gap-2">
      {a.start && (
        <Tip content={tip}>
          <Button size={size} variant="primary" disabled={disabled} loading={start.isPending} onClick={() => act(start, 'Started')}>
            Start
          </Button>
        </Tip>
      )}
      {a.resume && (
        <Tip content={tip}>
          <Button size={size} variant="primary" disabled={disabled} loading={resume.isPending} onClick={() => act(resume, 'Resumed')}>
            Resume
          </Button>
        </Tip>
      )}
      {a.retry && (
        <Tip content={tip}>
          <Button
            size={size}
            variant="primary"
            disabled={disabled}
            loading={retry.isPending}
            onClick={() => act(retry, a.retryLabel === 'Relaunch' ? 'Relaunched' : 'Retrying')}
          >
            {a.retryLabel}
          </Button>
        </Tip>
      )}
      {a.pause && (
        <Tip content={tip ?? 'Pauses at the end of the current step'}>
          <Button size={size} variant="secondary" disabled={disabled} loading={pause.isPending} onClick={() => act(pause, 'Pausing')}>
            Pause
          </Button>
        </Tip>
      )}
      {extra}
      {a.abort && <AbortButton repo={repo} itemKey={item.key} disabled={disabled} reason={tip} size={size} />}
    </div>
  )
}

export function AbortButton({
  repo,
  itemKey,
  disabled,
  reason,
  size = 'sm',
  label = 'Abort…',
  defaultReason = '',
}: {
  repo: string
  itemKey: string
  disabled: boolean
  reason?: string
  size?: 'sm' | 'md'
  label?: string
  defaultReason?: string
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(defaultReason)
  const [error, setError] = useState<string | null>(null)
  const abort = useAbortWorkItem(repo)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const r = text.trim()
    if (!r) {
      setError('Give a reason: it goes in the audit trail.')
      return
    }
    abort.mutate(
      { key: itemKey, reason: r },
      {
        onSuccess: () => {
          toast({ title: 'Aborted', description: itemKey, variant: 'success' })
          setOpen(false)
          setText('')
        },
      },
    )
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (o) {
          setError(null)
          setText((t) => t || defaultReason)
        }
      }}
    >
      <Tip content={reason}>
        <Button size={size} variant="danger" disabled={disabled} onClick={() => setOpen(true)}>
          {label}
        </Button>
      </Tip>
      <DialogContent title={`Abort ${itemKey}?`} description="The run stops for good. The reason goes in the audit trail." size="sm">
        <form onSubmit={submit} noValidate>
          <Field label="Reason" required error={error}>
            <Textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                if (error) setError(null)
              }}
              rows={3}
              placeholder="Why stop it?"
            />
          </Field>
          <DialogFooter>
            <DialogClose asChild>
              <Button size="sm" variant="secondary">
                Cancel
              </Button>
            </DialogClose>
            <Button size="sm" variant="danger" type="submit" loading={abort.isPending}>
              Abort
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
