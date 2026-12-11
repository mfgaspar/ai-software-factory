import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import {
  usePauseWorkItem,
  useRemoveWorkItemFromQueue,
  useResumeWorkItem,
  useRetryWorkItem,
  useSetWorkItemArchived,
  useStartWorkItem,
} from '@/api/queries'
import type { RunDetail, WorkItem } from '@/api/types'
import { itemActions } from '@/api/workItemActions'
import { AbortDialog, DeleteDialog } from '@/features/work-items/ConfirmDialogs'
import { tourTarget } from '@/features/advisory/tour/target'
import { projectPath } from '@/shell/format'
import { Button, Tip, toast } from '@/ui'

/**
 * Start / Pause / Resume / Retry, Edit and Delete… before the first run, and Abort… (reason
 * required), role-gated. One primary. `authoring: false` (mobile) leaves Edit out.
 */
export function ItemActions({
  repo,
  item,
  run,
  extra,
  size = 'sm',
  authoring = true,
}: {
  repo: string
  item: WorkItem
  run: RunDetail | undefined
  /** Trailing controls (View Traceability JSON). */
  extra?: React.ReactNode
  size?: 'sm' | 'md'
  authoring?: boolean
}) {
  const { can } = useCan()
  const navigate = useNavigate()
  const [dialog, setDialog] = useState<'abort' | 'delete' | null>(null)
  // Radix returns focus to the button that opened the dialog when it closes.
  const openDialog = (kind: 'abort' | 'delete') => () => setDialog(kind)
  const closeDialog = () => setDialog(null)
  const work = can('work', repo)
  // The shared rules (api/workItemActions), with the loaded run for the exact run status.
  const a = itemActions(item, { run })
  const start = useStartWorkItem(repo)
  const pause = usePauseWorkItem(repo)
  const resume = useResumeWorkItem(repo)
  const retry = useRetryWorkItem(repo)
  const archive = useSetWorkItemArchived(repo)
  const removeFromQueue = useRemoveWorkItemFromQueue(repo)
  const disabled = !work.allowed
  const tip = work.reason ?? undefined

  const act = (m: typeof start, done: string) =>
    m.mutate(item.key, { onSuccess: () => toast({ title: done, description: item.key, variant: 'success' }) })
  const setArchived = (archived: boolean) =>
    archive.mutate(
      { key: item.key, archived },
      { onSuccess: () => toast({ title: archived ? 'Archived' : 'Unarchived', description: item.key, variant: 'success' }) },
    )

  return (
    <div className="flex flex-wrap items-center gap-2">
      {a.start && (
        <Tip content={tip}>
          <Button size={size} variant="primary" disabled={disabled} loading={start.isPending} {...tourTarget('primary-action')} onClick={() => act(start, 'Started')}>
            Start
          </Button>
        </Tip>
      )}
      {a.resume && (
        <Tip content={tip}>
          <Button size={size} variant="primary" disabled={disabled} loading={resume.isPending} {...tourTarget('primary-action')} onClick={() => act(resume, 'Resumed')}>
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
            {...tourTarget('primary-action')}
            onClick={() => act(retry, a.retryLabel === 'Relaunch' ? 'Relaunched' : a.retryLabel === 'Restart' ? 'Restarted' : 'Retrying')}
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
      {a.edit && authoring && (
        <Tip content={tip}>
          <Button
            size={size}
            variant="secondary"
            disabled={disabled}
            onClick={() => navigate(projectPath(repo, `items/${encodeURIComponent(item.key)}/edit`))}
          >
            Edit
          </Button>
        </Tip>
      )}
      {item.status === 'queued' && !item.archived && (
        <Tip content={tip}>
          <Button
            size={size}
            variant="secondary"
            disabled={disabled}
            loading={removeFromQueue.isPending}
            onClick={() => removeFromQueue.mutate(item.key, {
              onSuccess: () => toast({ title: 'Removed from queue', description: item.key, variant: 'success' }),
            })}
          >
            Remove from Queue
          </Button>
        </Tip>
      )}
      {(item.archived || item.status === 'pending' || item.status === 'queued' || item.status === 'stopped') && (
        <Tip content={tip}>
          <Button
            size={size}
            variant="secondary"
            disabled={disabled}
            loading={archive.isPending}
            onClick={() => setArchived(!item.archived)}
          >
            {item.archived ? 'Unarchive' : 'Archive'}
          </Button>
        </Tip>
      )}
      {extra}
      {a.delete && (
        <Tip content={tip}>
          <Button size={size} variant="danger" disabled={disabled} onClick={openDialog('delete')}>
            Delete…
          </Button>
        </Tip>
      )}
      {a.abort && (
        <Tip content={tip}>
          <Button size={size} variant="danger" disabled={disabled} onClick={openDialog('abort')}>
            Abort…
          </Button>
        </Tip>
      )}
      <AbortDialog repo={repo} item={dialog === 'abort' ? item : null} onOpenChange={(o) => !o && closeDialog()} />
      <DeleteDialog
        repo={repo}
        item={dialog === 'delete' ? item : null}
        onOpenChange={(o) => !o && closeDialog()}
        onDeleted={() => navigate(projectPath(repo))}
      />
    </div>
  )
}
