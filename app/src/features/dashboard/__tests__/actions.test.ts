import { describe, expect, it } from 'vitest'
import type { WorkItem } from '@/api/types'
import { canAbort, isPausedByPerson, primaryAction } from '../actions'
import { gateChoices } from '../GateDialog'

type Item = Pick<WorkItem, 'status' | 'reason' | 'waiting_for' | 'abort_reason'>
const item = (over: Partial<Item>): Item => ({ status: 'pending', reason: null, waiting_for: null, abort_reason: null, ...over })
const gate = { kind: 'gate', step_id: 'clarify-gate', role: 'tech_lead' as const }

describe('primaryAction', () => {
  it.each<[string, Partial<Item>, string, string]>([
    ['pending', { status: 'pending' }, 'start', 'Start'],
    ['started', { status: 'started' }, 'pause', 'Pause'],
    ['gate', { status: 'needs_attention', waiting_for: gate }, 'review', 'Review Plan'],
    ['questions', { status: 'needs_attention', waiting_for: { kind: 'questions', step_id: 'clarify', role: null } }, 'answer', 'Answer'],
    ['message', { status: 'needs_attention', waiting_for: { kind: 'message', step_id: 'x', role: null } }, 'answer', 'Answer'],
    ['failed', { status: 'needs_attention', reason: "step 'implement' failed" }, 'retry', 'Retry'],
    ['paused', { status: 'stopped', reason: 'paused by local' }, 'resume', 'Resume'],
    ['aborted', { status: 'stopped', reason: 'Superseded', abort_reason: 'Superseded' }, 'view', 'View'],
    ['buggy', { status: 'buggy' }, 'retry', 'Relaunch'],
    ['completed', { status: 'completed' }, 'view', 'View'],
  ])('%s', (_, over, kind, label) => {
    expect(primaryAction(item(over))).toMatchObject({ kind, label })
  })

  it('uses the mobile labels', () => {
    expect(primaryAction(item({ status: 'started' }), { mobile: true }).label).toBe('Pause Run')
    expect(primaryAction(item({ status: 'needs_attention', waiting_for: gate }), { mobile: true })).toMatchObject({
      kind: 'answer',
      label: 'Review Clarifications',
    })
  })

  it('needs the work role for verbs only', () => {
    expect(primaryAction(item({ status: 'pending' })).needs).toBe('work')
    expect(primaryAction(item({ status: 'completed' })).needs).toBeNull()
    expect(primaryAction(item({ status: 'needs_attention', waiting_for: gate })).needs).toBeNull()
  })
})

describe('abort and pause helpers', () => {
  it('tells a person pause from an abort', () => {
    expect(isPausedByPerson(item({ status: 'stopped', reason: 'paused by alice' }))).toBe(true)
    expect(isPausedByPerson(item({ status: 'stopped', reason: 'no longer needed', abort_reason: 'no longer needed' }))).toBe(false)
  })

  it('offers abort on started, needs attention and paused items', () => {
    expect(canAbort(item({ status: 'started' }))).toBe(true)
    expect(canAbort(item({ status: 'needs_attention' }))).toBe(true)
    expect(canAbort(item({ status: 'stopped', reason: 'paused by local' }))).toBe(true)
    expect(canAbort(item({ status: 'stopped', reason: 'x', abort_reason: 'x' }))).toBe(false)
    expect(canAbort(item({ status: 'pending' }))).toBe(false)
    expect(canAbort(item({ status: 'completed' }))).toBe(false)
  })
})

describe('gateChoices', () => {
  it('picks the server strings, defaulting to approve/reject', () => {
    expect(gateChoices(['approve', 'reject'])).toEqual({ approve: 'approve', reject: 'reject' })
    expect(gateChoices(['Approve & plan', 'Abort'])).toEqual({ approve: 'Approve & plan', reject: 'Abort' })
    expect(gateChoices(null)).toEqual({ approve: 'approve', reject: 'reject' })
  })
})
