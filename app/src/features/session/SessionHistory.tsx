import { ArrowLeftIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { errorMessage } from '@/api/client'
import { useCan } from '@/api/access'
import type { SessionItem } from '@/api/types'
import { Button, Dialog, DialogClose, DialogContent, DialogFooter, Sheet, SheetContent, Skeleton, Tip } from '@/ui'
import { useArchivedSession, useOlderArchivedItems, useRestoreSession, useSession, useSessionHistory } from './api'
import { HandoffCard } from './HandoffCard'
import { newSessionNote } from './SessionHeader'
import { QuestionCard } from './QuestionCard'
import { SessionThread } from './SessionThread'

const READ_ONLY = { allowed: false, reason: 'Archived sessions are read-only.' }

const when = (iso: string) => <time dateTime={iso}>{new Date(iso).toLocaleString()}</time>

/** The past sessions of a repo, newest first, in a drawer; picking one opens it. */
export function SessionHistory({
  repo,
  open,
  onOpenChange,
  onOpen,
}: {
  repo: string
  open: boolean
  onOpenChange: (open: boolean) => void
  onOpen: (id: string) => void
}) {
  const history = useSessionHistory(repo)
  const archived = history.data?.filter((s) => s.status === 'archived')
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent title="History" description="Past sessions of this project, newest first. They open read-only." width={420}>
        {history.isError ? (
          <p role="alert" className="font-mono text-xs text-critical-ink">
            {errorMessage(history.error)}
          </p>
        ) : !archived ? (
          <div role="status" aria-label="Loading history" className="flex flex-col gap-2">
            <Skeleton className="h-12" />
            <Skeleton className="h-12" />
          </div>
        ) : archived.length === 0 ? (
          <p className="text-sm text-muted">No past sessions yet. New session moves the current one here.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {archived.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onClick={() => onOpen(s.id)}
                  className="flex w-full flex-col gap-1 rounded-control border border-line bg-card px-3 py-2 text-left hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
                >
                  <span className="truncate text-sm font-semibold">{s.first_message ?? 'Untitled session'}</span>
                  <span className="font-mono text-xs text-muted">
                    {s.archived_at ? <>Archived {when(s.archived_at)}</> : <>Started {when(s.created_at)}</>}
                    {` · ${s.items} ${s.items === 1 ? 'item' : 'items'}`}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  )
}

/**
 * A past session, read-only: no composer and no answerable cards. Restore (confirmed: it
 * says what happens to the current session) makes it current.
 */
export function ArchivedSession({
  repo,
  id,
  onBack,
  onRestored,
}: {
  repo: string
  id: string
  onBack: () => void
  onRestored: () => void
}) {
  const { can } = useCan()
  const work = can('work', repo)
  const session = useArchivedSession(repo, id)
  const older = useOlderArchivedItems(repo, id)
  const restore = useRestoreSession(repo)
  const current = useSession(repo).data?.state
  const [confirming, setConfirming] = useState(false)

  const doRestore = async () => {
    try {
      await restore.mutateAsync(id)
      setConfirming(false)
      onRestored()
    } catch {
      // Shown as a toast; the dialog stays open to try again.
    }
  }

  const renderCard = (item: Extract<SessionItem, { kind: 'question' | 'handoff' }>) =>
    item.kind === 'question' ? (
      <QuestionCard item={item} onAnswer={() => {}} canAnswer={READ_ONLY} />
    ) : (
      <HandoffCard item={item} onDecide={() => {}} readOnly />
    )

  return (
    <section aria-label="Archived session" className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <Button size="sm" variant="ghost" onClick={onBack}>
          <ArrowLeftIcon aria-hidden /> Back to current session
        </Button>
        <p className="text-sm text-muted">
          {session.data ? <>Session started {when(session.data.session.created_at)} · </> : null}
          Archived sessions are read-only.
        </p>
        <div className="ml-auto">
          <Tip content={work.allowed ? undefined : work.reason}>
            <Button size="sm" variant="primary" disabled={!work.allowed} onClick={() => setConfirming(true)}>
              Restore
            </Button>
          </Tip>
        </div>
      </div>
      <Dialog open={confirming} onOpenChange={(open) => !restore.isPending && setConfirming(open)}>
        <DialogContent
          size="sm"
          title="Restore this session?"
          description={current ? newSessionNote(current) : 'The current one moves to history.'}
          showClose={!restore.isPending}
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={restore.isPending}>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="primary" loading={restore.isPending} onClick={() => void doRestore()}>
              Restore session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {session.isError ? (
        <p role="alert" className="px-4 py-3 font-mono text-xs text-critical-ink">
          {errorMessage(session.error)}
        </p>
      ) : !session.data ? (
        <div role="status" aria-label="Loading the session" className="flex flex-col gap-2 p-4">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <SessionThread
          repo={repo}
          items={session.data.items}
          hasMore={session.data.has_more}
          onLoadOlder={() => older.mutate()}
          renderCard={renderCard}
          readOnly
        />
      )}
    </section>
  )
}
