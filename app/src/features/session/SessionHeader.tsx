import { CounterClockwiseClockIcon, PlusIcon } from '@radix-ui/react-icons'
import { useState, type ReactNode } from 'react'
import type { Access } from '@/api/access'
import type { HeaderState, SessionPhase } from '@/api/types'
import { Button, Dialog, DialogClose, DialogContent, DialogFooter, Tip } from '@/ui'
import { StageItem, type Stage } from './StageChip'

/** The chip of the chapter Compose is in. */
function currentStage({ state, activity_label }: HeaderState): Stage {
  switch (state) {
    case 'working':
      return { label: 'Working on it ...', tone: 'info', busy: true, detail: activity_label }
    case 'waiting_for_you':
      return { label: 'Waiting for you', tone: 'attention', detail: 'Answer the card or send a message.' }
    case 'done':
      return { label: 'Done', tone: 'positive' }
    case 'failed':
      return { label: 'Failed', tone: 'critical', detail: 'Retry the run from the thread.' }
    case 'idle':
      return { label: 'Idle', tone: 'neutral', detail: 'Send a message to continue.' }
  }
}

/**
 * What New session (and Restore) does to the current session: it moves to history; a
 * brainstorming that is not working (waiting for you, stopped or failed) is ended, its
 * unapproved design summary set aside; queued messages are cancelled.
 */
export function newSessionNote(state: HeaderState): string {
  const parts = ['The current one moves to history.']
  if ((state.chapter ?? 'brainstorming') === 'brainstorming' && state.state !== 'idle') {
    parts.push('The brainstorming in progress is ended there, and its unapproved design summary set aside.')
  }
  if (state.queued > 0) parts.push(`${state.queued} queued ${state.queued === 1 ? 'message is' : 'messages are'} cancelled.`)
  return parts.join(' ')
}

function startingPoint(state: HeaderState): string {
  if (state.starting_point === 'new_project') return 'New project'
  const n = state.published_documents
  return `${n} published ${n === 1 ? 'document' : 'documents'}`
}

/**
 * The session at a glance: the chapter stepper (Brainstorming → Fidelity Consolidation) with the state
 * chip on the current one, what Compose works from, and New session (confirmed) / History.
 * While a past session is open it only says so (the chips describe the current session).
 */
export function SessionHeader({
  state,
  onNewSession,
  onOpenHistory,
  canStartNew = { allowed: true, reason: null },
  startingNew = false,
  viewingHistory = false,
  actions,
}: {
  state: HeaderState
  /** Called once the person confirmed. */
  onNewSession: () => Promise<unknown> | void
  onOpenHistory: () => void
  canStartNew?: Access
  startingNew?: boolean
  /** A past session is open: the current session's chapter, state and New session are hidden. */
  viewingHistory?: boolean
  /** More controls for the current session, before New session. */
  actions?: ReactNode
}) {
  const [confirming, setConfirming] = useState(false)
  const chapter: SessionPhase = state.chapter ?? 'brainstorming'
  const current = currentStage(state)
  const stage = (phase: SessionPhase): Stage =>
    phase === chapter
      ? current
      : phase === 'brainstorming'
        ? { label: 'Done', tone: 'positive', detail: 'The design summary is approved.' }
        : { label: 'Next', tone: 'neutral', detail: 'Starts once you approve the design summary.' }

  const confirm = async () => {
    try {
      await onNewSession()
      setConfirming(false)
    } catch {
      // The error is shown as a toast; the dialog stays open to try again.
    }
  }

  return (
    <section aria-label="Session" className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3">
      {viewingHistory ? (
        <span className="text-sm font-semibold">Viewing a past session</span>
      ) : (
        <>
          <ol aria-label="Chapters" className="flex flex-wrap items-center gap-2">
            <StageItem name="Brainstorming" stage={stage('brainstorming')} current={chapter === 'brainstorming'} live={chapter === 'brainstorming'} />
            <li aria-hidden="true" className="hidden h-px w-6 bg-line-strong sm:block" />
            <StageItem
              name="Fidelity Consolidation"
              stage={stage('fidelity_consolidation')}
              current={chapter === 'fidelity_consolidation'}
              live={chapter === 'fidelity_consolidation'}
            />
          </ol>
          <span className="font-mono text-xs text-muted">{startingPoint(state)}</span>
        </>
      )}
      <div className="ml-auto flex items-center gap-2">
        {!viewingHistory && actions}
        {!viewingHistory && (
          <Tip content={canStartNew.allowed ? undefined : canStartNew.reason}>
            <Button size="sm" variant="tertiary" disabled={!canStartNew.allowed} onClick={() => setConfirming(true)}>
              <PlusIcon aria-hidden /> New session
            </Button>
          </Tip>
        )}
        <Button size="sm" variant="tertiary" onClick={onOpenHistory}>
          <CounterClockwiseClockIcon aria-hidden /> History
        </Button>
      </div>
      <Dialog open={confirming} onOpenChange={(open) => !startingNew && setConfirming(open)}>
        <DialogContent
          size="sm"
          title="Start a new session?"
          description={newSessionNote(state)}
          showClose={!startingNew}
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={startingNew}>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="primary" loading={startingNew} onClick={() => void confirm()}>
              Start new session
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
