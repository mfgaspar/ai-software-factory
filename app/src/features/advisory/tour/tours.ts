import { pausedHeadline, type TourId } from '../suggest'
import type { TourStep } from './TourProvider'

/** What each tour points at, in order. Words are for someone who has never seen the screen. */
export const TOURS: Record<TourId, TourStep[]> = {
  gate: [
    {
      target: 'item-header',
      title: 'This feature is paused at the plan review',
      why: "It won't continue until someone decides.",
    },
    {
      target: 'gate-review',
      title: 'Read what it intends to do',
      why: 'This is your chance to catch a wrong approach before any code is written.',
    },
    {
      target: 'gate-note',
      title: "If you'll reject, say why here first",
      why: 'So whoever restarts it knows what to change.',
    },
    {
      target: 'gate-buttons',
      title: 'Approve or reject',
      why: 'Approve lets it build. Reject stops the run.',
      advanceWhen: (i) => i.waiting_for?.kind !== 'gate',
    },
  ],
  failed: [
    {
      target: 'item-header',
      title: (i) => `It failed at ${i.current_step ?? 'a step'}`,
      why: 'The run stopped on an error.',
    },
    { target: 'failed-step', title: 'Open this step to read its log', why: 'The log says what went wrong.' },
    {
      target: 'primary-action',
      title: 'Click Retry',
      why: 'Retry carries on from the failed step.',
      advanceWhen: (i) => i.status !== 'needs_attention',
    },
  ],
  buggy: [
    {
      target: 'failed-step',
      title: 'These tests still failed after the retries',
      why: 'Open the step to see which checks failed.',
    },
    {
      target: 'primary-action',
      title: 'Click Relaunch',
      why: 'It starts a fresh attempt from this point.',
      advanceWhen: (i) => i.status !== 'buggy',
    },
  ],
  refused: [
    {
      target: 'reason',
      title: (i) => `It couldn't start: ${i.start_error ?? i.reason ?? 'unknown reason'}`,
      why: "Fix what's wrong, or just try again if it was capacity.",
    },
    {
      target: 'primary-action',
      title: 'Click Start',
      why: 'It goes back into the queue.',
      advanceWhen: (i) => i.run_id !== null,
    },
  ],
  pending: [
    { target: 'item-header', title: "This hasn't started yet", why: 'Nothing runs until someone starts it.' },
    {
      target: 'primary-action',
      title: 'Click Start',
      why: "It starts now, or as soon as there's capacity.",
      advanceWhen: (i) => i.status !== 'pending',
    },
  ],
  paused: [
    {
      target: 'reason',
      title: pausedHeadline,
      why: 'Someone paused it on purpose; check before you carry on.',
    },
    {
      target: 'primary-action',
      title: 'Click Resume',
      why: 'It carries on where it stopped.',
      advanceWhen: (i) => i.status !== 'stopped',
    },
  ],
}
