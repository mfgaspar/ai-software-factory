import { useState } from 'react'
import { useCan, type Access } from '@/api/access'
import { errorMessage } from '@/api/client'
import { useConsolidation } from '@/api/queries'
import type { SessionItem } from '@/api/types'
import { ConsolidationDocuments, documentChanges, railPath, type SelectedDocument } from '@/features/foundation/ConsolidationDocuments'
import { FoundationSplitPane } from '@/features/foundation/FoundationSplitPane'
import { consolidationGate } from '@/features/project-new/consolidation'
import { Skeleton } from '@/ui'
import {
  useAnswerCard,
  useDecideHandoff,
  useNewSession,
  useOlderItems,
  useRefreshReportedDocuments,
  useSession,
  useSessionStream,
} from './api'
import { ClosingActions, ValidateWhenNeeded } from './ClosingActions'
import { Composer } from './Composer'
import { HandoffCard } from './HandoffCard'
import { QuestionCard } from './QuestionCard'
import { SessionHeader } from './SessionHeader'
import { ArchivedSession, SessionHistory } from './SessionHistory'
import { SessionThread } from './SessionThread'

type Question = Extract<SessionItem, { kind: 'question' }>

/**
 * Who may answer a card: any member (`work`); an approval card only its approver's role
 * (Tech lead), and not at all when it names no approver (the server refuses both).
 */
function answerAccess(item: Question, can: (action: 'work' | 'approve', repo: string) => Access, repo: string): Access {
  if (item.payload.kind !== 'approval') return can('work', repo)
  if (!item.payload.approver) return { allowed: false, reason: 'The approval names no approver' }
  return can('approve', repo)
}

/**
 * The foundation session (the Brainstorming page): the header, the live thread (question and
 * handoff cards answered in place, the latest closing card's next step) and the composer,
 * with the documents rail beside it. History opens a past session read-only in place of the
 * thread.
 */
export function SessionWorkspace({ repo }: { repo: string }) {
  const { can } = useCan()
  const work = can('work', repo)
  const session = useSession(repo)
  const stream = useSessionStream(repo)
  // Once merged, a closing card's documents are the published ones (the working copy may be gone).
  const merged = consolidationGate(useConsolidation(repo).data).merged
  const older = useOlderItems(repo)
  const answer = useAnswerCard(repo)
  const decide = useDecideHandoff(repo)
  const newSession = useNewSession(repo)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const [openDocument, setOpenDocument] = useState<SelectedDocument | null>(null)

  const renderCard = (item: Extract<SessionItem, { kind: 'question' | 'handoff' }>) =>
    item.kind === 'question' ? (
      <QuestionCard
        item={item}
        canAnswer={answerAccess(item, can, repo)}
        pending={answer.isPending && answer.variables?.itemId === item.id}
        onAnswer={(body) => answer.mutate({ itemId: item.id, ...body })}
      />
    ) : (
      <HandoffCard
        item={item}
        canDecide={work}
        pending={decide.isPending && decide.variables?.itemId === item.id ? decide.variables.choice : null}
        onDecide={(choice) => decide.mutate({ itemId: item.id, choice })}
      />
    )

  const view = session.data
  const latestClosing = view?.items.findLast((item) => item.kind === 'closing')
  const latestChapter = view?.items.findLast((item) => item.kind === 'chapter_started')
  // A new chapter or a finished run (its closing card) can rewrite documents already reported.
  useRefreshReportedDocuments(
    repo,
    view?.state.documents,
    view && `${view.session.id}:${latestChapter?.id ?? ''}:${latestClosing?.id ?? ''}`,
  )
  const renderClosingActions = (item: Extract<SessionItem, { kind: 'closing' }>) =>
    item.id === latestClosing?.id && item.payload.next_step ? (
      <ClosingActions repo={repo} nextStep={item.payload.next_step} />
    ) : null

  let conversation
  if (session.isError) {
    conversation = (
      <p role="alert" className="p-4 font-mono text-xs text-critical-ink">
        {errorMessage(session.error)}
      </p>
    )
  } else if (!view) {
    conversation = (
      <div role="status" aria-label="Loading the session" className="flex flex-col gap-2 p-4">
        <Skeleton className="h-10" />
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    )
  } else {
    conversation = (
      <>
        <SessionHeader
          state={view.state}
          canStartNew={work}
          startingNew={newSession.isPending}
          viewingHistory={viewing !== null}
          onNewSession={async () => {
            await newSession.mutateAsync()
            setViewing(null)
          }}
          onOpenHistory={() => setHistoryOpen(true)}
          actions={latestClosing?.kind === 'closing' && latestClosing.payload.next_step ? null : <ValidateWhenNeeded repo={repo} />}
        />
        {viewing ? (
          <ArchivedSession repo={repo} id={viewing} onBack={() => setViewing(null)} onRestored={() => setViewing(null)} />
        ) : (
          <>
            {stream.stopped && (
              <p role="alert" className="border-b border-line px-4 py-2 font-mono text-xs text-critical-ink">
                Live updates stopped: {stream.stopped} Reload the page to see new messages.
              </p>
            )}
            <SessionThread
              repo={repo}
              items={view.items}
              state={view.state}
              hasMore={view.has_more}
              onLoadOlder={() => older.mutate()}
              renderCard={renderCard}
              renderClosingActions={renderClosingActions}
              onOpenDocument={(path) => setOpenDocument({ state: merged ? 'published' : 'working', path: railPath(path) })}
            />
            <Composer repo={repo} state={view.state} />
          </>
        )}
      </>
    )
  }

  return (
    <>
      <FoundationSplitPane
        repo={repo}
        conversation={
          <section
            aria-label="Brainstorming"
            className="flex min-h-[480px] min-w-0 flex-col rounded-sm border border-line bg-paper xl:min-h-0 xl:flex-1"
          >
            {conversation}
          </section>
        }
        documents={
          <ConsolidationDocuments
            repo={repo}
            changes={documentChanges(view?.state.documents ?? [])}
            selected={openDocument}
            onSelect={setOpenDocument}
          />
        }
      />
      <SessionHistory
        repo={repo}
        open={historyOpen}
        onOpenChange={setHistoryOpen}
        onOpen={(id) => {
          setViewing(id)
          setHistoryOpen(false)
        }}
      />
    </>
  )
}
