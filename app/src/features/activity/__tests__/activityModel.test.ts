import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { GrillEvent, RunEvent } from '@/api/types'
import { ActivityItem } from '../ActivityItem'
import { normalizeGrillActivity, normalizeRunActivities, type ActivityEntry } from '../activityModel'

const grill = (id: string, payload: Record<string, unknown>, kind = 'activity'): GrillEvent =>
  ({
    id,
    seq: Number(id.replace(/\D/g, '')) || 1,
    kind,
    at: '2026-12-11T12:00:00Z',
    by: null,
    payload,
  }) as GrillEvent

const run = (seq: number, exec_id: string, event: unknown): RunEvent =>
  ({
    seq,
    ts: '2026-12-11T12:00:00Z',
    run_id: 'run-1',
    exec_id,
    hook_exec_id: null,
    type: 'engine_event',
    event,
  }) as RunEvent

describe('normalizeGrillActivity', () => {
  it('uses readable operation labels and keeps sensitive search input out of the summary', () => {
    const cases = [
      [{ category: 'read', label: 'Read file', path: 'src/main.ts' }, 'read', 'Read file'],
      [{ category: 'file_change', label: 'Create file', path: 'src/new.ts' }, 'file_change', 'Create file'],
      [{ category: 'file_change', label: 'Edit file', path: 'src/main.ts' }, 'file_change', 'Edit file'],
      [{ category: 'search', label: 'Search files', query: 'private search text', result: { hits: 3 } }, 'search', 'Search files'],
      [{ category: 'command', label: 'Run command', result: { exit_code: 2, output: 'failed' } }, 'command', 'Run command'],
    ] as const

    for (const [payload, category, label] of cases) {
      const entry = normalizeGrillActivity(grill(`event-${label.length}`, {
        turn_id: 'turn-1',
        state: 'done',
        ...payload,
      }))
      expect(entry).toMatchObject({ category, label, state: 'done' })
      expect(JSON.stringify(entry)).not.toContain('private search text')
      expect(entry?.result?.summary ?? '').not.toMatch(/(?:^|\D)exit 2(?:\D|$)/)
    }
  })

  it('preserves valid statuses, durations, change counts, and safe result details', () => {
    expect(normalizeGrillActivity(grill('activity-1', {
      category: 'command',
      label: 'Run command',
      state: 'running',
      duration_ms: 17,
    }))).toMatchObject({ state: 'running', durationMs: 17 })

    expect(normalizeGrillActivity(grill('activity-2', {
      category: 'command',
      label: 'Run command',
      state: 'failed',
      duration_ms: 1200,
      result: { exit_code: 2, output: 'Exit code 2\nuseful failure detail', error: 'useful failure detail' },
    }))).toMatchObject({
      state: 'failed',
      durationMs: 1200,
      result: { summary: 'Exit status: 2', detail: 'useful failure detail', error: 'useful failure detail' },
    })

    expect(normalizeGrillActivity(grill('activity-3', {
      category: 'file_change',
      label: 'Edit file',
      state: 'done',
      change: { added: 2, removed: 1, preview: ['+new', '-old'] },
    }))).toMatchObject({ change: { added: 2, removed: 1, preview: ['+new', '-old'] } })
  })

  it('tolerates absent and invalid fields and rejects non-activity events', () => {
    expect(normalizeGrillActivity(grill('activity-1', {}))).toMatchObject({
      category: 'other',
      label: 'Agent action',
      state: 'running',
    })
    expect(normalizeGrillActivity(grill('activity-2', {
      category: 'search',
      state: 'unknown',
      duration_ms: -1,
      result: { hits: -2, output: 4, error: false },
      change: { added: -1, removed: 'many' },
    }))).toMatchObject({ category: 'search', state: 'running' })
    expect(normalizeGrillActivity(grill('message-1', { category: 'read' }, 'message'))).toBeNull()
  })

  it('keeps failed search status without exposing query-bearing errors or output', () => {
    const entry = normalizeGrillActivity(grill('activity-4', {
      category: 'search',
      state: 'failed',
      query: 'private grill query',
      result: {
        error: 'Search failed for private grill query',
        output: 'Backend could not search private grill query',
      },
    }))

    expect(entry).toMatchObject({
      category: 'search',
      state: 'failed',
      result: { error: 'Search failed' },
    })
    expect(JSON.stringify(entry)).not.toContain('private grill query')
  })
})

describe('normalizeRunActivities', () => {
  it('pairs tool calls and results, normalizes statuses, and keeps safe result details', () => {
    const entries = normalizeRunActivities([
      run(1, 'exec-1', { kind: 'tool_call', call_id: 'read-1', name: 'Read', input: { file_path: 'src/main.ts' } }),
      run(2, 'exec-1', { kind: 'tool_result', call_id: 'read-1', output: 'contents', is_error: false, duration_ms: 30 }),
      run(3, 'exec-1', { kind: 'tool_call', call_id: 'search-1', name: 'Grep', input: { pattern: 'secret query' } }),
      run(4, 'exec-1', { kind: 'tool_result', call_id: 'search-1', output: 'a.ts\nb.ts', is_error: false, duration_ms: 1200 }),
      run(5, 'exec-1', { kind: 'tool_call', call_id: 'edit-1', name: 'Edit', input: { file_path: 'src/main.ts', old_string: 'old', new_string: 'new\nnext' } }),
      run(6, 'exec-1', { kind: 'tool_result', call_id: 'edit-1', output: 'ok', is_error: false, duration_ms: 900 }),
      run(7, 'exec-1', { kind: 'tool_call', call_id: 'bash-1', name: 'Bash', input: { command: 'secret command' } }),
      run(8, 'exec-1', { kind: 'tool_result', call_id: 'bash-1', output: 'Exit code: 2\nbuild failed', is_error: true, duration_ms: 2400 }),
    ], ['exec-1'])

    expect(entries).toMatchObject([
      { category: 'read', label: 'Read file', state: 'done', path: 'src/main.ts', durationMs: 30 },
      { category: 'search', label: 'Search files', state: 'done', durationMs: 1200, result: { summary: '2 hits' } },
      { category: 'file_change', label: 'Edit file', state: 'done', path: 'src/main.ts', change: { added: 2, removed: 1 } },
      { category: 'command', label: 'Run command', state: 'failed', durationMs: 2400, result: { summary: 'Exit status: 2', error: 'build failed' } },
    ])
    const renderedSummary = entries.map(({ label, path, result }) => [label, path, result?.summary].join(' '))
    expect(renderedSummary.join(' ')).not.toContain('secret query')
    expect(renderedSummary.join(' ')).not.toContain('secret command')
    expect(renderedSummary.join(' ')).not.toMatch(/(?:^|\D)exit 2(?:\D|$)/)
  })

  it('handles unknown tools, unpaired calls, missing identifiers, and execution filtering', () => {
    const entries = normalizeRunActivities([
      run(1, 'exec-1', { kind: 'tool_call', call_id: 'x', name: 'MysteryTool', input: { query: 'do not show' } }),
      run(2, 'exec-1', { kind: 'tool_call', name: 'Bash', input: null }),
      run(3, 'exec-2', { kind: 'tool_call', call_id: 'other', name: 'Read', input: { path: 'ignored' } }),
    ], ['exec-1'])

    expect(entries).toMatchObject([
      { category: 'other', label: 'Use MysteryTool', state: 'running' },
      { category: 'command', label: 'Run command', state: 'running' },
    ])
    expect(JSON.stringify(entries)).not.toContain('do not show')
  })

  it('keeps failed search status without exposing query-bearing tool output or showing a hit count', () => {
    const [entry] = normalizeRunActivities([
      run(1, 'exec-1', { kind: 'tool_call', call_id: 'search-failed', name: 'Grep', input: { pattern: 'private query' } }),
      run(2, 'exec-1', { kind: 'tool_result', call_id: 'search-failed', output: 'Search backend unavailable for private query: access denied', is_error: true, duration_ms: 80 }),
    ], ['exec-1'])

    expect(entry).toMatchObject({
      category: 'search',
      label: 'Search files',
      state: 'failed',
      result: { error: 'Search failed' },
    })
    expect(entry?.result?.summary).toBeUndefined()
    expect(JSON.stringify(entry)).not.toContain('private query')
  })

  it('keeps up to six final command-result lines after the exit status', () => {
    const [entry] = normalizeRunActivities([
      run(1, 'exec-1', { kind: 'tool_call', call_id: 'bash-many-lines', name: 'Bash', input: { command: 'secret command' } }),
      run(2, 'exec-1', {
        kind: 'tool_result',
        call_id: 'bash-many-lines',
        output: 'Exit code: 0\nline 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7',
        is_error: false,
        duration_ms: 100,
      }),
    ], ['exec-1'])

    expect(entry?.result?.detail).toBe('line 2\nline 3\nline 4\nline 5\nline 6\nline 7')
    expect(entry?.result?.summary).toBe('Exit status: 0')
  })
})

describe('ActivityItem', () => {
  it.each(['conversation', 'step-log'] as const)('renders only inline activity prose as Markdown on %s', (surface) => {
    const entry: ActivityEntry = {
      id: 'markdown-activity',
      category: 'command',
      label: '**literal label**',
      state: 'failed',
      path: 'src/file.md',
      description: '**Description** with `description-code` and [link text](https://example.test)',
      durationMs: 1200,
      change: { added: 2, removed: 1 },
      result: {
        summary: '**Summary** with `summary-code`',
        error: '**Failure** with `error-code`',
        detail: '**literal command detail**\n[not a link](https://example.test)',
      },
    }

    const { container } = render(createElement(ActivityItem, { entry, surface }))

    expect(screen.getByText('Description').tagName).toBe('STRONG')
    expect(screen.getByText('description-code').tagName).toBe('CODE')
    expect(screen.getByText('link text').tagName).toBe('SPAN')
    expect(container.querySelector('a')).toBeNull()
    expect(screen.getByText('Summary').tagName).toBe('STRONG')
    expect(screen.getByText('summary-code').tagName).toBe('CODE')
    expect(screen.getByText('Failure').tagName).toBe('STRONG')
    expect(screen.getByText('error-code').tagName).toBe('CODE')
    expect(container.querySelector('p')).toHaveTextContent('**literal label**')
    expect([...container.querySelectorAll('strong')].map((node) => node.textContent)).not.toContain('literal label')
    expect(screen.getByText(/src\/file\.md/)).toBeInTheDocument()
    expect(screen.getByText(/\+2 −1/)).toBeInTheDocument()
    expect(container.querySelector('p')).toHaveTextContent('1.2s')

    fireEvent.click(screen.getByText('Result details'))
    const pre = container.querySelector('pre')
    expect(pre?.textContent).toBe('**literal command detail**\n[not a link](https://example.test)')
    expect(pre?.querySelector('strong, a, code')).toBeNull()
  })

  it.each(['conversation', 'step-log'] as const)('keeps raw HTML inert in activity prose on %s', (surface) => {
    const entry: ActivityEntry = {
      id: 'raw-html-activity',
      category: 'other',
      label: 'Agent action',
      state: 'done',
      description: 'Before <img src=x onerror=alert(1)> after',
    }

    const { container } = render(createElement(ActivityItem, { entry, surface }))

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[onerror]')).toBeNull()
    expect(container).toHaveTextContent('Before')
    expect(container).toHaveTextContent('after')
  })

  it.each(['conversation', 'step-log'] as const)('keeps failed search errors generic when rendered on %s', (surface) => {
    const entry = normalizeGrillActivity(grill('activity-search-error', {
      category: 'search',
      state: 'failed',
      query: 'private search text',
      result: { error: 'Search failed for private search text' },
    }))
    expect(entry).not.toBeNull()

    const { container } = render(createElement(ActivityItem, { entry: entry!, surface }))

    expect(container).toHaveTextContent('Search failed')
    expect(container).not.toHaveTextContent('private search text')
  })

  it('keeps command output in an accessible disclosure', () => {
    const [entry] = normalizeRunActivities([
      run(1, 'exec-1', { kind: 'tool_call', call_id: 'bash-1', name: 'Bash', input: { command: 'private command' } }),
      run(2, 'exec-1', { kind: 'tool_result', call_id: 'bash-1', output: 'Exit code: 0\nfirst line\nsecond line', is_error: false, duration_ms: 250 }),
    ], ['exec-1'])
    render(createElement(ActivityItem, { entry, surface: 'step-log' }))

    expect(screen.getByText(/Completed/)).toHaveTextContent('Run command')
    expect(screen.queryByText('private command')).not.toBeInTheDocument()
    const detail = screen.getByText(/first line/)
    expect(detail).not.toBeVisible()
    fireEvent.click(screen.getByText('Result details'))
    expect(detail).toBeVisible()
  })
})
