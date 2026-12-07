/*
 * What a work item needs from a person, read from its status alone: one `Suggestion` per
 * item that needs somebody (or is queued), null for the ones that don't (started, completed,
 * aborted). The per-status rules (what is a failed run, who paused it, what the button does)
 * stay in api/workItemActions.ts; this only names the situation and who it is for.
 */
import { ROLE_LABEL, canDo, holdsRole } from '@/api/access'
import type { Me, Role, WorkItem } from '@/api/types'
import { type PrimaryAction, isFailedRun, isPausedByPerson, notStarted, primaryAction } from '@/api/workItemActions'

export type Situation = 'gate' | 'questions' | 'failed' | 'refused' | 'stalled' | 'blocked' | 'buggy' | 'pending' | 'queued' | 'paused'
/** The guided tours: one per situation that has something on screen to point at. */
export type TourId = 'gate' | 'failed' | 'refused' | 'buggy' | 'pending' | 'paused'

export interface Suggestion {
  situation: Situation
  /** Whether this person's role lets them do it. */
  forYou: boolean
  /** Plain words, shown on the row. */
  headline: string
  /** Who or what it needs, set when !forYou. */
  waitingOn: string | null
  primary: PrimaryAction
  tour: TourId | null
  /** Sort order, 0 first. */
  rank: number
  /** ISO; when the item last changed. */
  since: string
}

const GATE_HEADLINE = 'Review the plan and approve or reject'
const QUESTIONS_HEADLINE = "It's waiting for answers to its questions, which the app can't take yet: answer them from the CLI"

interface Shape {
  situation: Situation
  headline: string
  tour: TourId | null
  rank: number
}

/** Why the server refused to start it, or "unknown reason" when it didn't say. */
export const startError = (item: WorkItem): string => item.start_error ?? item.reason ?? 'unknown reason'

/** The step it is at, or "a step" when unknown. */
export const stepName = (item: WorkItem): string => item.current_step ?? 'a step'

/** "Paused by Ana. Check with them before you resume", or without a name when the reason has none. */
export function pausedHeadline(item: WorkItem): string {
  const who = /^paused by\s+(\S.*)$/i.exec(item.reason ?? '')?.[1]
  return who ? `Paused by ${who}. Check with them before you resume` : 'Paused. Check who paused it before you resume'
}

/** Name the situation, or null when nobody needs to act. Order matters: first match wins. */
function shapeOf(item: WorkItem): Shape | null {
  if (notStarted(item)) {
    if (item.status === 'queued' && item.start_mode === 'auto')
      return { situation: 'queued', headline: "Queued: starts when there's capacity", tour: null, rank: 4 }
    if (item.status === 'pending' || item.status === 'queued')
      return { situation: 'pending', headline: 'Not started yet. Start it', tour: 'pending', rank: 4 }
    return {
      situation: 'refused',
      headline: `It couldn't start: ${startError(item)}. Start it again`,
      tour: 'refused',
      rank: 2,
    }
  }
  const kind = item.waiting_for?.kind
  if (item.status === 'needs_attention' && kind === 'gate')
    return { situation: 'gate', headline: GATE_HEADLINE, tour: 'gate', rank: 0 }
  if (item.status === 'needs_attention' && kind)
    return { situation: 'questions', headline: QUESTIONS_HEADLINE, tour: null, rank: 0 }
  if (isFailedRun(item))
    return {
      situation: 'failed',
      headline: `It failed at ${stepName(item)}. Check the log, then Retry`,
      tour: 'failed',
      rank: 1,
    }
  if (item.status === 'needs_attention')
    return {
      situation: 'stalled',
      headline: 'It stopped without a reason. Open it to see what happened',
      tour: null,
      rank: 2,
    }
  if (item.status === 'blocked')
    return {
      situation: 'blocked',
      headline: 'Verification needs a prerequisite. Resolve it, then retry verification',
      tour: null,
      rank: 1,
    }
  if (item.status === 'buggy')
    return {
      situation: 'buggy',
      headline: 'Tests failed after the retries. Look at what failed, then Relaunch',
      tour: 'buggy',
      rank: 1,
    }
  if (isPausedByPerson(item)) {
    return { situation: 'paused', headline: pausedHeadline(item), tour: 'paused', rank: 3 }
  }
  return null
}

export function suggestFor(item: WorkItem, ctx: { repo: string; me: Me | null | undefined }): Suggestion | null {
  const shape = shapeOf(item)
  if (!shape) return null
  const { repo, me } = ctx

  let forYou: boolean
  let waitingOn: string | null = null
  if (shape.situation === 'queued') {
    forYou = false
    waitingOn = 'Waiting for capacity'
  } else {
    const gated = shape.situation === 'gate' || shape.situation === 'questions'
    const role: Role = gated ? (item.waiting_for?.role ?? 'member') : 'member'
    forYou = gated ? holdsRole(me, repo, role) : canDo(me, 'work', repo).allowed
    if (!forYou)
      waitingOn =
        shape.situation === 'gate' ? `Needs a ${ROLE_LABEL[role]} to approve` : `Needs a ${ROLE_LABEL[role]} of ${repo}`
  }

  return { ...shape, forYou, waitingOn, primary: primaryAction(item), since: item.updated_at }
}
