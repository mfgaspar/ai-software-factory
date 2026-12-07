import { describe, expect, it } from 'vitest'
import type { AuditEntry, RunEvent } from '@/api/types'
import { fixtures } from '@/test/msw/handlers'
import { describeAudit, describeTool, eventToLine, gatePassed, linesFor, messagesFor, relativeTime, summarizeInput } from '../logLines'

const events = fixtures.events.events
const base = { seq: 1, ts: '2026-11-27T23:01:43.261720+00:00', run_id: 'r', exec_id: 'e', hook_exec_id: null }

describe('eventToLine', () => {
  it('maps agent messages, tool calls and results', () => {
    expect(eventToLine({ ...base, type: 'engine_event', event: { kind: 'message', text: 'Hello' } })).toMatchObject({
      kind: 'message',
      text: 'Hello',
    })
    expect(
      eventToLine({ ...base, type: 'engine_event', event: { kind: 'tool_call', call_id: 'c', name: 'Read', input: { file_path: 'README.md' } } }),
    ).toMatchObject({ kind: 'tool', text: 'Read README.md' })
    // a good result is not shown; a failed one says so
    expect(
      eventToLine({ ...base, type: 'engine_event', event: { kind: 'tool_result', call_id: 'c', output: 'ok', is_error: false, duration_ms: 3 } }),
    ).toBeNull()
    expect(
      eventToLine({ ...base, type: 'engine_event', event: { kind: 'tool_result', call_id: 'c', output: 'boom', is_error: true, duration_ms: null } }),
    ).toMatchObject({ kind: 'error', text: 'That did not work: boom' })
  })

  it('says what a tool does in plain words', () => {
    expect(describeTool('Bash', { command: 'npm test' })).toBe('Ran npm test')
    expect(describeTool('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' })).toBe('Edited a.ts')
    expect(describeTool('Grep', { pattern: 'foo' })).toBe('Searched for foo')
    expect(describeTool('Frob', {})).toBe('Used Frob')
  })

  it('maps step and gate events to system lines, a failed step to an error', () => {
    expect(
      eventToLine({ ...base, type: 'step_finished', step_id: 'plan', status: 'failed', error: 'exit 1', cost_usd: 0 }),
    ).toMatchObject({ kind: 'error' })
    expect(
      eventToLine({ ...base, type: 'gate_waiting', step_id: 'clarify-gate', message: 'Review', options: ['approve', 'reject'] }),
    ).toMatchObject({ kind: 'system', text: 'Waiting for you: Review (approve or reject)' })
    expect(eventToLine({ ...base, type: 'run_finished', status: 'completed' } as RunEvent)).toBeNull()
  })

  it('summarizes tool input', () => {
    expect(summarizeInput({ pattern: 'def ', path: 'billing' })).toBe('billing pattern=def')
    expect(summarizeInput({ a: 1 })).toBe('{"a":1}')
  })
})

describe('linesFor / messagesFor', () => {
  it("keeps only the step's executions", () => {
    const specify = fixtures.runCompleted.steps.find((s) => s.step_id === 'specify')!.exec_id
    const lines = linesFor(events, [specify])
    expect(lines[0].text).toContain('Started specify')
    expect(lines.some((l) => l.text === 'Reading the request and the codebase to scope the feature.')).toBe(true)
    expect(lines.some((l) => l.text.includes('clarify'))).toBe(false)
    const clarify = fixtures.runCompleted.steps.find((s) => s.step_id === 'clarify-run')!.exec_id
    expect(messagesFor(events, [clarify])).toEqual([
      'Found 3 ambiguities worth settling before planning.',
      'Recorded 3 clarifications in the spec. Please review them at the gate.',
    ])
  })
})

describe('audit', () => {
  const entry = (action: string, detail: Record<string, unknown> = {}, result = 'ok'): AuditEntry => ({
    id: 'a',
    ts: '2026-11-27T23:01:50Z',
    actor_id: 'u',
    actor_name: 'Alice',
    action,
    repo_id: null,
    work_item_id: 'CB-1',
    run_id: null,
    detail,
    result,
  })

  it('humanizes actions', () => {
    expect(describeAudit(entry('work_item_gate', { choice: 'approve' }))).toBe('Answered the gate: approve')
    expect(describeAudit(entry('work_item_abort', { reason: 'wrong spec' }))).toBe('Aborted it: wrong spec')
    expect(describeAudit(entry('denied:approve'))).toBe('Was refused: approve')
    expect(describeAudit(entry('work_item_frobnicate'))).toBe('Frobnicate')
    expect(describeAudit(entry('work_item_create', { source: 'jira', source_key: 'ENG-102', import: true }))).toBe(
      'Imported from Jira ENG-102',
    )
    expect(describeAudit(entry('work_item_create', { source: 'azure_devops', source_key: 'AB#7', import: true }))).toBe(
      'Imported from Azure DevOps AB#7',
    )
    expect(describeAudit(entry('work_item_create'))).toBe('Created the work item')
  })

  it('knows when the gate passed', () => {
    expect(gatePassed(events)).toBe(true)
    expect(gatePassed([], [entry('work_item_gate', { choice: 'approve' })])).toBe(true)
    expect(gatePassed([], [entry('work_item_gate', { choice: 'reject' })])).toBe(false)
  })

  it('says how long ago', () => {
    const now = Date.parse('2026-11-27T23:11:50Z')
    expect(relativeTime('2026-11-27T23:11:40Z', now)).toBe('just now')
    expect(relativeTime('2026-11-27T23:01:50Z', now)).toBe('10 min ago')
  })
})
