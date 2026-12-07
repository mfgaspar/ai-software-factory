import { describe, expect, it } from 'vitest'
import type { Me, WorkItem } from '@/api/types'
import { primaryAction } from '@/api/workItemActions'
import { type Situation, type TourId, suggestFor } from '../suggest'

const UPDATED = '2026-12-03T10:00:00Z'
const makeItem = (over: Partial<WorkItem>): WorkItem =>
  ({
    id: 'CB-1',
    key: 'CB-1',
    number: 1,
    repo_id: 'repo_1',
    type: 'feature',
    title: 'Something',
    spec: '',
    priority: 'P2',
    start_mode: 'manual',
    engine: 'auto',
    inputs: {},
    source: 'manual',
    source_key: null,
    created_by: 'local',
    created_at: UPDATED,
    updated_at: UPDATED,
    feature_id: null,
    run_ids: [],
    start_error: null,
    abort_reason: null,
    aborted_by: null,
    label: 'feat/',
    workflow: 'automated',
    status: 'pending',
    reason: null,
    waiting_for: null,
    run_id: null,
    run_status: null,
    branch: null,
    current_step: null,
    progress: null,
    cost_usd: 0,
    diff: { files: 0, added: 0, removed: 0 },
    ...over,
  }) as WorkItem

const admin: Me = { id: 'local', name: 'local', email: null, admin: true, kind: 'local', repos: {} }
const member: Me = { ...admin, admin: false, repos: { app: 'member' } }
const lead: Me = { ...admin, admin: false, repos: { app: 'tech_lead' } }
const stranger: Me = { ...admin, admin: false, repos: {} }

const gate = { kind: 'gate', step_id: 'clarify-gate', role: 'tech_lead' as const }
const GATE: Partial<WorkItem> = { status: 'needs_attention', run_id: 'r', waiting_for: gate }
const FAILED: Partial<WorkItem> = {
  status: 'needs_attention',
  run_id: 'r',
  run_status: 'failed',
  current_step: 'implement',
  reason: "step 'implement' failed: boom",
}
const GATE_HEADLINE = 'Review the plan and approve or reject'
const FAILED_HEADLINE = 'It failed at implement. Check the log, then Retry'
const QUESTIONS_HEADLINE = "It's waiting for answers to its questions, which the app can't take yet: answer them from the CLI"

type Row = [
  name: string,
  over: Partial<WorkItem>,
  me: Me,
  situation: Situation,
  forYou: boolean,
  headline: string,
  waitingOn: string | null,
  tour: TourId | null,
  rank: number,
]

const TABLE: Row[] = [
  ['gate, lead', GATE, lead, 'gate', true, GATE_HEADLINE, null, 'gate', 0],
  ['gate, member', GATE, member, 'gate', false, GATE_HEADLINE, 'Needs a Tech lead to approve', 'gate', 0],
  [
    'questions',
    { status: 'needs_attention', run_id: 'r', waiting_for: { kind: 'question', step_id: 'clarify', role: 'member' } },
    member,
    'questions',
    true,
    QUESTIONS_HEADLINE,
    null,
    null,
    0,
  ],
  [
    'message',
    { status: 'needs_attention', run_id: 'r', waiting_for: { kind: 'message', step_id: 'brainstorming', role: 'member' } },
    member,
    'questions',
    true,
    QUESTIONS_HEADLINE,
    null,
    null,
    0,
  ],
  ['failed run', FAILED, member, 'failed', true, FAILED_HEADLINE, null, 'failed', 1],
  [
    'failed run, no current step',
    { ...FAILED, current_step: null },
    member,
    'failed',
    true,
    'It failed at a step. Check the log, then Retry',
    null,
    'failed',
    1,
  ],
  [
    'buggy',
    { status: 'buggy', run_id: 'r', run_status: 'failed' },
    member,
    'buggy',
    true,
    'Tests failed after the retries. Look at what failed, then Relaunch',
    null,
    'buggy',
    1,
  ],
  [
    'blocked',
    { status: 'blocked', run_id: 'r', run_status: 'completed', reason: 'Enable Safari WebDriver' },
    member,
    'blocked',
    true,
    'Verification needs a prerequisite. Resolve it, then retry verification',
    null,
    null,
    1,
  ],
  [
    'stalled',
    { status: 'needs_attention', run_id: 'r', run_status: 'paused', waiting_for: null },
    member,
    'stalled',
    true,
    'It stopped without a reason. Open it to see what happened',
    null,
    null,
    2,
  ],
  [
    'refused start',
    { status: 'needs_attention', run_id: null, start_error: 'no capacity' },
    member,
    'refused',
    true,
    "It couldn't start: no capacity. Start it again",
    null,
    'refused',
    2,
  ],
  [
    'refused start, reason only',
    { status: 'needs_attention', run_id: null, reason: 'No test command' },
    member,
    'refused',
    true,
    "It couldn't start: No test command. Start it again",
    null,
    'refused',
    2,
  ],
  [
    'refused start, no reason at all',
    { status: 'needs_attention', run_id: null, start_error: null, reason: null },
    member,
    'refused',
    true,
    "It couldn't start: unknown reason. Start it again",
    null,
    'refused',
    2,
  ],
  [
    'paused',
    { status: 'stopped', run_id: 'r', run_status: 'paused', reason: 'paused by ana' },
    member,
    'paused',
    true,
    'Paused by ana. Check with them before you resume',
    null,
    'paused',
    3,
  ],
  [
    'paused, nobody named',
    { status: 'stopped', run_id: 'r', run_status: 'paused', reason: 'paused by' },
    member,
    'paused',
    true,
    'Paused. Check who paused it before you resume',
    null,
    'paused',
    3,
  ],
  [
    'pending manual',
    { status: 'pending', start_mode: 'manual' },
    member,
    'pending',
    true,
    'Not started yet. Start it',
    null,
    'pending',
    4,
  ],
  [
    'queued auto',
    { status: 'queued', start_mode: 'auto' },
    member,
    'queued',
    false,
    "Queued: starts when there's capacity",
    'Waiting for capacity',
    null,
    4,
  ],
  ['failed, no role', FAILED, stranger, 'failed', false, FAILED_HEADLINE, 'Needs a Member of app', 'failed', 1],
  ['gate, admin with no repos', GATE, admin, 'gate', true, GATE_HEADLINE, null, 'gate', 0],
  [
    'questions, no role',
    { status: 'needs_attention', run_id: 'r', waiting_for: { kind: 'question', step_id: 'clarify', role: 'member' } },
    stranger,
    'questions',
    false,
    QUESTIONS_HEADLINE,
    'Needs a Member of app',
    null,
    0,
  ],
]

describe('suggestFor', () => {
  it.each(TABLE)('%s', (_, over, me, situation, forYou, headline, waitingOn, tour, rank) => {
    const item = makeItem(over)
    const s = suggestFor(item, { repo: 'app', me })
    expect(s).toMatchObject({ situation, forYou, headline, waitingOn, tour, rank, since: item.updated_at })
  })

  it('returns null for started, completed and aborted items', () => {
    for (const over of [
      { status: 'started' },
      { status: 'completed' },
      { status: 'stopped', abort_reason: 'Superseded', run_status: 'aborted' },
    ] as Partial<WorkItem>[])
      expect(suggestFor(makeItem({ run_id: 'r', ...over }), { repo: 'app', me: admin })).toBeNull()
  })

  it('primary comes from primaryAction', () => {
    const item = makeItem({ status: 'buggy', run_id: 'r' })
    expect(suggestFor(item, { repo: 'app', me: admin })!.primary).toEqual(primaryAction(item))
  })
})
