import { DotsHorizontalIcon } from '@radix-ui/react-icons'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Access } from '@/api/access'
import { useCan } from '@/api/access'
import {
  usePauseWorkItem,
  useRemoveWorkItemFromQueue,
  useResumeWorkItem,
  useRetryWorkItem,
  useSetWorkItemArchived,
  useStartWorkItem,
  type WorkItemVerb,
} from '@/api/queries'
import type { WorkItem } from '@/api/types'
import { DONE, itemActions } from '@/api/workItemActions'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Tip,
  toast,
} from '@/ui'
import { AbortDialog, DeleteDialog, MarkCompletedDialog } from '@/features/work-items/ConfirmDialogs'
import { GateDialog } from './GateDialog'

type Dialogs = { kind: 'gate' | 'abort' | 'delete' | 'complete'; item: WorkItem } | null

interface ActionsContextValue {
  repo: string
  work: Access
  approve: Access
  /** `/p/:repo/items/:key[/sub]` plus the date range. */
  itemHref(key: string, sub?: string): string
  run(verb: WorkItemVerb, item: WorkItem): void
  /** The verb pending for this key, if any. */
  pending(key: string): WorkItemVerb | null
  setArchived(item: WorkItem, archived: boolean): void
  archiving(key: string): boolean
  removeFromQueue(item: WorkItem): void
  removing(key: string): boolean
  open(kind: 'gate' | 'abort' | 'delete' | 'complete', item: WorkItem, from?: HTMLElement | null): void
}

const ActionsContext = createContext<ActionsContextValue | null>(null)

function useActions() {
  const ctx = useContext(ActionsContext)
  if (!ctx) throw new Error('useActions outside <ItemActionsProvider>')
  return ctx
}

/** Owns the action mutations and dialogs for every row. */
export function ItemActionsProvider({ repo, children }: { repo: string; children: ReactNode }) {
  const { can } = useCan()
  const navigate = useNavigate()
  const range = useDateRange()
  const start = useStartWorkItem(repo)
  const pause = usePauseWorkItem(repo)
  const resume = useResumeWorkItem(repo)
  const retry = useRetryWorkItem(repo)
  const { mutate: mutateRemove, isPending: removePending, variables: removeVariables } = useRemoveWorkItemFromQueue(repo)
  const { mutate: mutateArchive, isPending: archivePending, variables: archiveVariables } = useSetWorkItemArchived(repo)
  const [dialog, setDialog] = useState<Dialogs>(null)
  const returnFocus = useRef<HTMLElement | null>(null)

  const mutations = useMemo(() => ({ start, pause, resume, retry }), [start, pause, resume, retry])

  const run = useCallback(
    (verb: WorkItemVerb, item: WorkItem) => {
      mutations[verb].mutate(item.key, {
        onSuccess: () => toast({ title: `${item.key} ${DONE[verb]}`, variant: 'success', duration: 3000 }),
      })
    },
    [mutations],
  )

  const pending = useCallback(
    (key: string): WorkItemVerb | null => {
      for (const verb of ['start', 'pause', 'resume', 'retry'] as const) {
        const m = mutations[verb]
        if (m.isPending && m.variables === key) return verb
      }
      return null
    },
    [mutations],
  )
  const setArchived = useCallback(
    (item: WorkItem, archived: boolean) => {
      mutateArchive(
        { key: item.key, archived },
        { onSuccess: () => toast({ title: `${item.key} ${archived ? 'archived' : 'unarchived'}`, variant: 'success' }) },
      )
    },
    [mutateArchive],
  )
  const archiving = useCallback(
    (key: string) => archivePending && archiveVariables?.key === key,
    [archivePending, archiveVariables],
  )
  const removeFromQueue = useCallback(
    (item: WorkItem) => mutateRemove(item.key, {
      onSuccess: () => toast({ title: `${item.key} removed from queue`, variant: 'success' }),
    }),
    [mutateRemove],
  )
  const removing = useCallback((key: string) => removePending && removeVariables === key, [removePending, removeVariables])

  const open = useCallback((kind: 'gate' | 'abort' | 'delete' | 'complete', item: WorkItem, from?: HTMLElement | null) => {
    if (kind === 'gate' && item.waiting_for?.step_id === 'skills-gate') {
      void navigate(projectPath(repo, `items/${encodeURIComponent(item.key)}`) + range.search)
      return
    }
    returnFocus.current = from ?? null
    setDialog({ kind, item })
  }, [navigate, repo, range.search])

  const close = useCallback((next: boolean) => {
    if (next) return
    setDialog(null)
    const el = returnFocus.current
    // The dialog has no Radix trigger (one dialog serves every row): put focus back by hand.
    if (el) requestAnimationFrame(() => el.isConnected && el.focus())
  }, [])

  const value = useMemo<ActionsContextValue>(
    () => ({
      repo,
      work: can('work', repo),
      approve: can('approve', repo),
      itemHref: (key, sub = '') => projectPath(repo, `items/${encodeURIComponent(key)}${sub}`) + range.search,
      run,
      pending,
      setArchived,
      archiving,
      removeFromQueue,
      removing,
      open,
    }),
    [repo, can, range.search, run, pending, setArchived, archiving, removeFromQueue, removing, open],
  )

  return (
    <ActionsContext.Provider value={value}>
      {children}
      <GateDialog
        repo={repo}
        item={dialog?.kind === 'gate' ? dialog.item : null}
        approve={value.approve}
        itemHref={value.itemHref}
        onOpenChange={close}
      />
      <AbortDialog repo={repo} item={dialog?.kind === 'abort' ? dialog.item : null} onOpenChange={close} />
      <DeleteDialog repo={repo} item={dialog?.kind === 'delete' ? dialog.item : null} onOpenChange={close} />
      <MarkCompletedDialog repo={repo} item={dialog?.kind === 'complete' ? dialog.item : null} onOpenChange={close} />
    </ActionsContext.Provider>
  )
}

/** The row's one state-specific action (Start, Pause, Review Plan, Retry, Resume, Relaunch, View…). */
export function PrimaryActionButton({
  item,
  mobile = false,
  fullWidth = false,
}: {
  item: WorkItem
  mobile?: boolean
  fullWidth?: boolean
}) {
  const { work, itemHref, run, pending, setArchived, archiving, open } = useActions()
  if (item.archived) {
    return (
      <Button
        size={mobile ? 'md' : 'sm'}
        variant="secondary"
        fullWidth={fullWidth}
        aria-label={`Unarchive ${item.key}`}
        disabled={!work.allowed}
        loading={archiving(item.key)}
        onClick={() => setArchived(item, false)}
      >
        Unarchive
      </Button>
    )
  }
  const action = itemActions(item, { mobile }).primary
  const label = `${action.label} ${item.key}`
  const size = mobile ? 'md' : 'sm'

  if (action.kind === 'view' || action.kind === 'answer') {
    return (
      <Button asChild size={size} variant={action.kind === 'view' ? 'tertiary' : 'secondary'} fullWidth={fullWidth}>
        <Link to={itemHref(item.key)} aria-label={label}>
          {action.label}
        </Link>
      </Button>
    )
  }

  if (action.kind === 'review') {
    return (
      <Button
        size={size}
        variant="primary"
        fullWidth={fullWidth}
        aria-label={label}
        aria-haspopup="dialog"
        onClick={(e) => open('gate', item, e.currentTarget)}
      >
        {action.label}
      </Button>
    )
  }

  const verb = action.kind
  const busy = pending(item.key) === verb
  const blocked = action.needs === 'work' && !work.allowed
  return (
    <Tip content={blocked ? (work.reason ?? undefined) : undefined}>
      <Button
        size={size}
        variant={verb === 'start' || verb === 'resume' ? 'primary' : 'secondary'}
        fullWidth={fullWidth}
        aria-label={label}
        loading={busy}
        disabled={blocked}
        onClick={() => run(verb, item)}
      >
        {action.label}
      </Button>
    </Tip>
  )
}

/** "More actions for CB-n": Inspect; Edit and Delete before it has a run; Abort… while it can stop. */
export function RowMenu({ item, onGuide }: { item: WorkItem; onGuide?: () => void }) {
  const { work, itemHref, setArchived, removeFromQueue, removing, open } = useActions()
  const navigate = useNavigate()
  const trigger = useRef<HTMLButtonElement>(null)
  const actions = itemActions(item)
  const editable = actions.edit
  const abortable = actions.abort
  const gated = !work.allowed
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton ref={trigger} aria-label={`More actions for ${item.key}`} size="sm">
          <DotsHorizontalIcon />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {onGuide && <DropdownMenuItem onSelect={onGuide}>Guide me</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => navigate(itemHref(item.key))}>Inspect</DropdownMenuItem>
        {editable && (
          <DropdownMenuItem disabled={gated} onSelect={() => navigate(itemHref(item.key, '/edit'))}>
            Edit
          </DropdownMenuItem>
        )}
        {item.status === 'queued' && !item.archived && (
          <DropdownMenuItem disabled={gated || removing(item.key)} onSelect={() => removeFromQueue(item)}>
            Remove from Queue
          </DropdownMenuItem>
        )}
        {(editable || abortable) && <DropdownMenuSeparator />}
        {actions.delete && (
          <DropdownMenuItem variant="danger" disabled={gated} onSelect={() => open('delete', item, trigger.current)}>
            Delete…
          </DropdownMenuItem>
        )}
        {item.status === 'blocked' && (
          <DropdownMenuItem disabled={gated} onSelect={() => open('complete', item, trigger.current)}>
            Mark Completed
          </DropdownMenuItem>
        )}
        {abortable && (
          <DropdownMenuItem variant="danger" disabled={gated} onSelect={() => open('abort', item, trigger.current)}>
            Abort…
          </DropdownMenuItem>
        )}
        {!item.archived && (item.status === 'pending' || item.status === 'queued' || item.status === 'stopped') && (
          <DropdownMenuItem disabled={gated} onSelect={() => setArchived(item, true)}>
            Archive
          </DropdownMenuItem>
        )}
        {gated && (editable || abortable) && work.reason && (
          <p className="px-3 pt-1 pb-2 font-mono text-xs text-muted">{work.reason}</p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
