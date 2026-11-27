import type { AccessAction } from '@/api/access'
import type { WorkItem } from '@/api/types'

/**
 * What the primary button on a queue row does:
 * - `start` / `pause` / `resume` / `retry`: POST the verb;
 * - `review`: open the quick clarify-gate modal (desktop) or the item page (mobile);
 * - `answer` / `view`: go to the item page.
 */
export type PrimaryKind = 'start' | 'pause' | 'resume' | 'retry' | 'review' | 'answer' | 'view'

export interface PrimaryAction {
  kind: PrimaryKind
  label: string
  /** The role check the button itself needs (null: anyone may click it). */
  needs: AccessAction | null
}

type Item = Pick<WorkItem, 'status' | 'reason' | 'waiting_for' | 'abort_reason'>

/** Stopped because a person paused it ("paused by local"), not aborted. */
export function isPausedByPerson(item: Item): boolean {
  return item.status === 'stopped' && !item.abort_reason && /^paused by\b/i.test(item.reason ?? '')
}

/** Abort is offered on running, waiting and paused items. */
export function canAbort(item: Item): boolean {
  return item.status === 'started' || item.status === 'needs_attention' || isPausedByPerson(item)
}

/** The per-status primary action (design/test.md FR-03.3; mobile labels per FR-09.1). */
export function primaryAction(item: Item, { mobile = false }: { mobile?: boolean } = {}): PrimaryAction {
  switch (item.status) {
    case 'pending':
      return { kind: 'start', label: 'Start', needs: 'work' }
    case 'started':
      return { kind: 'pause', label: mobile ? 'Pause Run' : 'Pause', needs: 'work' }
    case 'needs_attention': {
      const kind = item.waiting_for?.kind
      if (kind === 'gate')
        return mobile
          ? { kind: 'answer', label: 'Review Clarifications', needs: null }
          : { kind: 'review', label: 'Review Plan', needs: null }
      if (kind) return { kind: 'answer', label: mobile ? 'Review Clarifications' : 'Answer', needs: null }
      // Failed step or a refused start: nothing to answer, try again.
      return { kind: 'retry', label: 'Retry', needs: 'work' }
    }
    case 'stopped':
      return isPausedByPerson(item)
        ? { kind: 'resume', label: 'Resume', needs: 'work' }
        : { kind: 'view', label: 'View', needs: null }
    case 'buggy':
      return { kind: 'retry', label: 'Relaunch', needs: 'work' }
    default:
      return { kind: 'view', label: 'View', needs: null }
  }
}

/** What an item waits for, in a few words ("Gate clarify-gate", "Questions", or the failure). */
export function waitingText(item: WorkItem): string {
  const w = item.waiting_for
  if (w?.kind === 'gate') return `Gate ${w.step_id ?? ''}`.trim()
  if (w?.kind === 'questions' || w?.kind === 'question') return 'Clarifying questions'
  if (w?.kind === 'message') return 'Waiting for a message'
  return item.start_error ?? item.reason ?? 'Needs attention'
}

/** Toast title once a verb succeeded: "CB-4 paused". */
export const DONE: Record<'start' | 'pause' | 'resume' | 'retry', string> = {
  start: 'started',
  pause: 'paused',
  resume: 'resumed',
  retry: 'relaunched',
}
