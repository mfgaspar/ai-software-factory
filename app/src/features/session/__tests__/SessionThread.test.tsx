import { fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import type { HeaderState, SessionItem } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { awaitingReply, SessionThread } from '../SessionThread'

const REPO = 'billing-engine-v2'
const ME = fixtures.me.name

let seq = 0
function item<K extends SessionItem['kind']>(
  kind: K,
  payload: Extract<SessionItem, { kind: K }>['payload'],
  extra: Partial<SessionItem> = {},
): SessionItem {
  seq += 1
  return {
    id: `itm_${seq}`,
    seq,
    chapter: 1,
    at: '2026-12-06T09:00:00Z',
    by: null,
    run_id: null,
    kind,
    payload,
    ...extra,
  } as SessionItem
}
const activity = (label: string, state: 'running' | 'done' | 'failed' | 'skipped', detail: string | null = null) =>
  item('activity', { label, state, detail, step_id: null })

function renderThread(items: SessionItem[], props: Partial<Parameters<typeof SessionThread>[0]> = {}) {
  return renderApp(
    <SessionThread
      repo={REPO}
      items={items}
      hasMore={false}
      onLoadOlder={() => {}}
      renderCard={(i) => <div>card:{i.kind}</div>}
      {...props}
    />,
  )
}

function scrollBox(el: HTMLElement, { scrollTop, scrollHeight = 1000, clientHeight = 200 }: { scrollTop: number; scrollHeight?: number; clientHeight?: number }) {
  Object.defineProperty(el, 'scrollHeight', { configurable: true, value: scrollHeight })
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: clientHeight })
  el.scrollTop = scrollTop
  fireEvent.scroll(el)
}

const headerState = (state: HeaderState['state'], activity_label: string | null = null): HeaderState => ({
  chapter: 'brainstorming',
  state,
  activity_label,
  queued: 0,
  starting_point: 'new_project',
  published_documents: 0,
  documents: [],
})
const said = (delivery: 'sent' | 'queued' | 'cancelled') =>
  item('message', { text: 'Hi', attachments: [], delivery })
const replied = () => item('reply', { text: 'Hello' })

describe('awaitingReply', () => {
  it('is set from the person\'s message until the reply shows up', () => {
    const working = headerState('working', 'Reading the design')
    expect(awaitingReply([said('sent')], working)).toBe('Reading the design')
    expect(awaitingReply([said('sent')], headerState('waiting_for_you'))).toBe('Working on it ...')
    expect(awaitingReply([said('sent'), activity('Discussing', 'running')], working)).toBe('Reading the design')
    expect(awaitingReply([said('sent'), replied()], working)).toBeNull()
  })

  it('is set from an answered question card while the run works on', () => {
    const card = (answer: { values: string[]; other: null; by: string; at: string } | null) =>
      item('question', {
        question_id: 'q', source: 'fidelity', select: 'single', prompt: 'p', details: [], options: ['a'],
        recommended: [], allow_other: false, required: true, answer, obsolete: false,
      })
    const answer = { values: ['a'], other: null, by: ME, at: '2026-01-01T00:00:00Z' }
    expect(awaitingReply([card(answer)], headerState('working', 'Checking'))).toBe('Checking')
    expect(awaitingReply([card(answer)], headerState('waiting_for_you'))).toBe('Working on it ...')
    expect(awaitingReply([card(answer)], headerState('done'))).toBeNull()
    expect(awaitingReply([card(null)], headerState('working'))).toBeNull()
  })

  it('is set from a decided handoff card, not an open one', () => {
    const card = (decision: unknown) => item('handoff', { decision } as never)
    const decided = { choice: 'start', by: ME, at: '2026-01-01T00:00:00Z' }
    expect(awaitingReply([card(decided)], headerState('waiting_for_you'))).toBe('Working on it ...')
    expect(awaitingReply([card(null)], headerState('waiting_for_you'))).toBeNull()
    expect(awaitingReply([card(decided)], headerState('done'))).toBe('Working on it ...') // Start: Consolidation is next
    expect(awaitingReply([card({ ...decided, choice: 'keep_talking' })], headerState('done'))).toBeNull()
  })

  it('is not set for a held or cancelled message, a failed run, or a past session', () => {
    expect(awaitingReply([said('queued')], headerState('idle'))).toBeNull()
    expect(awaitingReply([said('queued')], headerState('working'))).not.toBeNull()
    expect(awaitingReply([said('cancelled')], headerState('working'))).toBeNull()
    expect(awaitingReply([said('sent')], headerState('failed'))).toBeNull()
    expect(awaitingReply([said('sent')], undefined)).toBeNull()
  })
})

describe('SessionThread', () => {
  it('shows a working spinner after the message, and drops it once the reply is in', () => {
    const sent = said('sent')
    const { rerender } = renderThread([sent], { state: headerState('working', 'Reading the design') })
    expect(screen.getByRole('status')).toHaveTextContent('Reading the design')
    const reply = replied()
    rerender(
      <SessionThread
        repo={REPO}
        items={[sent, reply]}
        hasMore={false}
        onLoadOlder={() => {}}
        renderCard={() => null}
        state={headerState('working')}
      />,
    )
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })


  it('renders chapters with dividers in order', () => {
    renderThread([
      item('chapter_started', { phase: 'brainstorming' }),
      item('message', { text: 'Hello there', attachments: [], delivery: 'sent' }, { by: 'Ana' }),
      item('reply', { text: 'Tell me **more**' }),
      item('chapter_started', { phase: 'fidelity_consolidation' }),
      item('run_status', { state: 'failed', error: 'engine crashed' }),
    ])
    expect(screen.getByRole('log')).toHaveAttribute('aria-live', 'polite')
    const dividers = screen.getAllByRole('separator')
    expect(dividers.map((d) => d.textContent)).toEqual(['Brainstorming', 'Consolidation'])
    const text = screen.getByRole('log').textContent ?? ''
    expect(text.indexOf('Hello there')).toBeLessThan(text.indexOf('Tell me'))
    expect(text.indexOf('Tell me')).toBeLessThan(text.indexOf('engine crashed'))
    expect(screen.getByText('more').tagName).toBe('STRONG')
  })

  it('folds consecutive activity into one group when one failed', async () => {
    const user = userEvent.setup()
    renderThread([
      item('reply', { text: 'Looking' }),
      activity('Read product/prd.md', 'done'),
      activity('Searched the code', 'failed'),
      item('reply', { text: 'Done looking' }),
      activity('Checked sections', 'done'),
    ])
    // finished steps are not worth a card; the group with a failure is
    const toggles = screen.getAllByRole('button', { name: /step/i })
    expect(toggles).toHaveLength(1)
    expect(screen.queryByText('Checked sections')).not.toBeInTheDocument()
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Read product/prd.md')).not.toBeInTheDocument()
    await user.click(toggles[0])
    expect(toggles[0]).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Read product/prd.md')).toBeInTheDocument()
    expect(screen.getByText('Searched the code')).toBeInTheDocument()
  })

  it('hides finished steps, however many, but shows a failed one', () => {
    renderThread([
      activity('Reviewing the design', 'done'),
      activity('Discussing the design', 'done'),
      item('reply', { text: 'Hi' }),
      activity('Broken', 'failed'),
    ])
    expect(screen.queryByText('Discussing the design')).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: /step/i })).toHaveLength(1)
  })

  it('opens a group while a step runs and marks failures', () => {
    renderThread([
      activity('Read one', 'done'),
      activity('Drafting prd', 'running', 'section 2'),
      activity('Broken step', 'failed'),
    ])
    expect(screen.getByRole('button', { name: /step/i })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('section 2')).toBeInTheDocument()
    expect(screen.getByLabelText('Running')).toBeInTheDocument()
    expect(screen.getByLabelText('Done')).toBeInTheDocument()
    expect(screen.getByLabelText('Failed')).toBeInTheDocument()
  })

  it('renders question and handoff items through renderCard', () => {
    renderThread([
      item('question', {
        question_id: 'q', source: 'brainstorming', select: 'text', prompt: 'p', details: [], options: [],
        recommended: [], allow_other: false, required: true, answer: null, obsolete: false,
      }),
    ])
    expect(screen.getByText('card:question')).toBeInTheDocument()
  })

  it('shows a queued message with cancel for its sender only', async () => {
    const user = userEvent.setup()
    const cancelled: string[] = []
    server.use(
      http.delete(`${DEMO_URL}/repos/:repo/session/messages/:id`, ({ params }) => {
        cancelled.push(String(params.id))
        return HttpResponse.json({ item: {} })
      }),
    )
    const mine = item('message', { text: 'my queued note', attachments: [], delivery: 'queued' }, { by: ME })
    const theirs = item('message', { text: 'their queued note', attachments: [], delivery: 'queued' }, { by: 'Someone Else' })
    renderThread([mine, theirs])
    await screen.findByRole('button', { name: 'Cancel' })
    expect(screen.getAllByText('queued')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1)
    expect(screen.getByText('Someone Else')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(cancelled).toEqual([mine.id]))
  })

  it('knows its sender by id, not by a name someone else may share', async () => {
    const mine = item('message', { text: 'mine', attachments: [], delivery: 'queued', actor_id: fixtures.me.id }, { by: 'Ana' })
    const namesake = item('message', { text: 'a namesake', attachments: [], delivery: 'queued', actor_id: 'someone-else' }, { by: ME })
    renderThread([mine, namesake])
    await screen.findByRole('button', { name: 'Cancel' })
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1)
  })

  it('shows jump to latest when scrolled up', async () => {
    const user = userEvent.setup()
    renderThread([item('reply', { text: 'one' })])
    const log = screen.getByRole('log')
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
    scrollBox(log, { scrollTop: 100 })
    const jump = await screen.findByRole('button', { name: 'Jump to latest' })
    await user.click(jump)
    expect(log.scrollTop).toBe(1000)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument())
  })

  it('loads older items when scrolled to the top', () => {
    const onLoadOlder = vi.fn()
    renderThread([item('reply', { text: 'one' })], { hasMore: true, onLoadOlder })
    const log = screen.getByRole('log')
    scrollBox(log, { scrollTop: 300 })
    expect(onLoadOlder).not.toHaveBeenCalled()
    scrollBox(log, { scrollTop: 0 })
    expect(onLoadOlder).toHaveBeenCalledTimes(1)
  })

  it('does not ask for older items when there are none', () => {
    const onLoadOlder = vi.fn()
    renderThread([item('reply', { text: 'one' })], { hasMore: false, onLoadOlder })
    scrollBox(screen.getByRole('log'), { scrollTop: 0 })
    expect(onLoadOlder).not.toHaveBeenCalled()
  })

  it('closing card opens a document', async () => {
    const user = userEvent.setup()
    const onOpenDocument = vi.fn()
    renderThread(
      [item('closing', { documents: [{ path: 'product/prd.md', change: 'added' }], verdict: 'PASS', next_step: 'merge' })],
      { onOpenDocument, renderClosingActions: () => <button>Merge now</button> },
    )
    expect(screen.getByText('PASS')).toBeInTheDocument()
    expect(screen.getByText(/merge/i, { selector: '[data-next-step]' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Merge now' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /product\/prd\.md/ }))
    expect(onOpenDocument).toHaveBeenCalledWith('product/prd.md')
  })

  it('leaves out pauses that only wait for the person, and completions', () => {
    renderThread([
      item('run_status', { state: 'paused', reason: 'waiting for your message' }),
      item('run_status', { state: 'paused', reason: 'waiting for the handoff decision' }),
      item('run_status', { state: 'completed' }),
      item('run_status', { state: 'paused', reason: 'stopped by Ana' }),
    ])
    expect(screen.queryByText('Completed')).not.toBeInTheDocument()
    expect(screen.queryByText('waiting for your message')).not.toBeInTheDocument()
    expect(screen.queryByText('waiting for the handoff decision')).not.toBeInTheDocument()
    expect(screen.getByText('stopped by Ana')).toBeInTheDocument()
  })

  it('shows retry on a failed run', async () => {
    const user = userEvent.setup()
    const retried: string[] = []
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/session/retry/:run`, ({ params }) => {
        retried.push(String(params.run))
        return HttpResponse.json({})
      }),
    )
    renderThread([item('run_status', { state: 'failed', error: 'boom', retry: true }, { run_id: 'run_9' })])
    expect(screen.getByText('boom')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(retried).toEqual(['run_9']))
  })
})
