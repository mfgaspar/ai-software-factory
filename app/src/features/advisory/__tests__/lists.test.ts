import { describe, expect, it } from 'vitest'
import type { Me, WorkItem } from '@/api/types'
import { groupSuggestions } from '../lists'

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
    created_at: '2026-12-03T06:00:00Z',
    updated_at: '2026-12-03T10:00:00Z',
    feature_id: null,
    run_ids: [],
    start_error: null,
    abort_reason: null,
    aborted_by: null,
    archived: false,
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

const gate = (key: string, updated_at = '2026-12-03T10:00:00Z') =>
  makeItem({
    key,
    updated_at,
    status: 'needs_attention',
    run_id: 'r',
    waiting_for: { kind: 'gate', step_id: 'clarify-gate', role: 'tech_lead' },
  })
const buggy = (key: string, updated_at: string) => makeItem({ key, updated_at, status: 'buggy', run_id: 'r' })
const failed = (key: string, updated_at: string) =>
  makeItem({
    key,
    updated_at,
    status: 'needs_attention',
    run_id: 'r',
    run_status: 'failed',
    current_step: 'implement',
    reason: "step 'implement' failed: boom",
  })
const paused = (key: string, updated_at: string) =>
  makeItem({ key, updated_at, status: 'stopped', run_id: 'r', run_status: 'paused', reason: 'paused by ana' })
const pending = (key: string) => makeItem({ key, status: 'pending', start_mode: 'manual' })
const queued = (key: string) => makeItem({ key, status: 'queued', queued: true, start_mode: 'auto' })

describe('groupSuggestions', () => {
  it('orders Action needed rows by rank, then the longest wait first', () => {
    const entries = [
      { repo: 'a', items: [paused('PAUSED', '2026-12-03T07:00:00Z'), failed('FAILED', '2026-12-03T09:00:00Z')] },
      { repo: 'b', items: [gate('GATE'), buggy('BUGGY', '2026-12-03T08:00:00Z')] },
    ]
    expect(groupSuggestions(entries, admin).forYou.map((r) => r.item.key)).toEqual(['GATE', 'BUGGY', 'FAILED', 'PAUSED'])
  })

  it('breaks full ties by key', () => {
    const l = groupSuggestions([{ repo: 'a', items: [gate('B'), gate('A')] }], admin)
    expect(l.forYou.map((r) => r.item.key)).toEqual(['A', 'B'])
  })

  it('puts manual pending into one count per project, outside the badge', () => {
    const l = groupSuggestions(
      [
        { repo: 'a', items: [pending('A-1'), pending('A-2'), gate('A-3')] },
        { repo: 'b', items: [pending('B-1')] },
        { repo: 'c', items: [] },
      ],
      admin,
    )
    expect(l.pending).toEqual([
      { repo: 'a', count: 2 },
      { repo: 'b', count: 1 },
    ])
    expect(l.forYou.map((r) => r.item.key)).toEqual(['A-3'])
    expect(l.badge).toBe(1)
  })

  it('sends what you cannot act on to others, queued included', () => {
    const l = groupSuggestions([{ repo: 'app', items: [gate('G'), queued('Q')] }], member)
    expect(l.forYou).toEqual([])
    expect(l.others.map((r) => [r.item.key, r.suggestion.waitingOn])).toEqual([
      ['G', 'Needs a Tech lead to approve'],
      ['Q', 'Waiting for capacity'],
    ])
  })

  it('drops manual pending you cannot act on, keeping queued in others', () => {
    const stranger: Me = { ...admin, admin: false, repos: {} }
    const l = groupSuggestions([{ repo: 'app', items: [pending('P'), queued('Q')] }], stranger)
    expect(l.others.map((r) => r.item.key)).toEqual(['Q'])
    expect(l.forYou).toEqual([])
    expect(l.pending).toEqual([])
  })

  it('is empty for no entries', () =>
    expect(groupSuggestions([], admin)).toEqual({ forYou: [], others: [], pending: [], badge: 0 }))

  it('omits archived pending and stopped items from advice', () => {
    const lists = groupSuggestions(
      [{ repo: 'app', items: [pending('P'), { ...pending('H'), archived: true }, { ...paused('S', '2026-12-03T08:00:00Z'), archived: true }] }],
      admin,
    )
    expect(lists.pending).toEqual([{ repo: 'app', count: 1 }])
    expect(lists.forYou).toEqual([])
  })
})
