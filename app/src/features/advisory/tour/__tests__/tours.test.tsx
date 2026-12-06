import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Outlet } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { RunDetail, WorkItemDetail } from '@/api/types'
import ExecutionScreen from '@/features/execution/ExecutionScreen'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import type { TourId } from '../../suggest'
import { TourProvider, useTour, type TourStart } from '../TourProvider'
import { TOURS } from '../tours'

vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value: string }) => <pre data-testid="monaco">{value}</pre>,
  loader: { config: () => {} },
}))
vi.mock('@/lib/monaco', () => ({ JSON_THEME: 'test', YAML_THEME: 'test', defineThemes: () => {} }))

const REPO = 'billing-engine-v2'

let tour: TourStart
function Launcher() {
  const { start } = useTour()
  return <button onClick={() => start(tour)}>Launch</button>
}
const routes = [
  {
    element: (
      <TourProvider>
        <Launcher />
        <Outlet />
      </TourProvider>
    ),
    children: [
      { path: '/', element: <p>Home</p> },
      { path: '/p/:repo/items/:key', element: <ExecutionScreen /> },
    ],
  },
]

/** The completed run cut off at its first real failure, so the pipeline ends on a failed step. */
const FAILED_RUN_ID = 'run_failed'
const failedRun: RunDetail = (() => {
  const run = structuredClone(fixtures.runCompleted)
  const last = run.steps.findIndex((s) => s.status === 'failed')
  return { ...run, id: FAILED_RUN_ID, status: 'failed', steps: run.steps.slice(0, last + 1) }
})()

/** One item per situation, with the runs they need. */
const SITUATIONS: Record<TourId, { item: WorkItemDetail; run?: RunDetail }> = {
  gate: {
    item: fixtures.items.needs_attention,
    run: { ...fixtures.runGate, id: fixtures.items.needs_attention.run_id! },
  },
  failed: {
    item: {
      ...fixtures.items.needs_attention,
      waiting_for: null,
      run_status: 'failed',
      run_id: FAILED_RUN_ID,
      reason: 'step open-tasks failed',
    },
    run: failedRun,
  },
  buggy: { item: { ...fixtures.items.buggy, run_id: FAILED_RUN_ID }, run: failedRun },
  refused: {
    item: { ...fixtures.items.pending, start_error: 'No capacity right now', reason: null },
  },
  pending: { item: fixtures.items.pending },
  paused: { item: fixtures.items.stopped },
}

function serve(id: TourId) {
  const { item, run } = SITUATIONS[id]
  server.use(
    http.get(`${DEMO_URL}/repos/:repo/work-items/${item.key}`, () => HttpResponse.json(item)),
    ...(run ? [http.get(`${DEMO_URL}/runs/${run.id}`, () => HttpResponse.json(run))] : []),
  )
  return item
}

/** Serve the situation and open the app at `route` (default: home, where the launcher is). */
function setup(id: TourId, route = '/') {
  const item = serve(id)
  tour = { repo: REPO, key: item.key, tourId: id, steps: TOURS[id] }
  return { item, user: userEvent.setup(), ...renderApp(null, { route, routes }) }
}

describe('tours on the item screen', () => {
  it('the gate tour points at the review, the note and the buttons in order', async () => {
    const { user } = setup('gate')
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    const names = [
      'This feature is waiting at a review gate',
      'Read what it intends to do',
      "If you'll reject, say why here first",
      'Approve or reject',
    ]
    for (const name of names) {
      expect(await screen.findByRole('dialog', { name })).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /Next|Finish/ }))
    }
    expect(await screen.findByText(/Done\./)).toBeInTheDocument()
  })

  it('the gate tour names the item type, not just features', () => {
    const title = TOURS.gate[0].title as (i: WorkItemDetail) => string
    expect(title({ ...fixtures.items.needs_attention, type: 'bug' })).toBe('This bug is waiting at a review gate')
  })

  it('the refused and failed tours fall back when the server gives no reason or step', () => {
    const refused = TOURS.refused[0].title as (i: WorkItemDetail) => string
    const failed = TOURS.failed[0].title as (i: WorkItemDetail) => string
    expect(refused({ ...fixtures.items.pending, start_error: null, reason: null })).toBe("It couldn't start: unknown reason")
    expect(failed({ ...fixtures.items.needs_attention, current_step: null })).toBe('It failed at a step')
  })

  it.each(Object.keys(SITUATIONS) as TourId[])('every target in the %s tour is on screen', async (id) => {
    setup(id, `/p/${REPO}/items/${SITUATIONS[id].item.key}`)
    for (const step of TOURS[id]) {
      await waitFor(() => expect(document.querySelector(`[data-advisory="${step.target}"]`)).not.toBeNull())
    }
  })

  it('the gate tour moves on when someone else decides', async () => {
    const { user, queryClient, item } = setup('gate')
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    for (let i = 0; i < 3; i++) {
      await screen.findByRole('dialog')
      await user.click(screen.getByRole('button', { name: 'Next' }))
    }
    await screen.findByRole('dialog', { name: 'Approve or reject' })
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items/${item.key}`, () =>
        HttpResponse.json({ ...item, status: 'started', waiting_for: null, run_status: 'running' }),
      ),
    )
    await act(() => queryClient.refetchQueries())
    expect(await screen.findByText(/Done\./)).toBeInTheDocument()
  })

  it('ends with the note at once when someone else decides on an earlier step', async () => {
    const { user, queryClient, item } = setup('gate')
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('dialog', { name: 'This feature is waiting at a review gate' })
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByRole('dialog', { name: 'Read what it intends to do' })
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items/${item.key}`, () =>
        HttpResponse.json({ ...item, status: 'started', waiting_for: null, run_status: 'running' }),
      ),
    )
    await act(() => queryClient.refetchQueries())
    // Straight to the note: no step left pointing at a control that's gone, no 2 s waits.
    expect(await screen.findByText('This item has changed since. Nothing to show.', {}, { timeout: 500 })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Read what it intends to do' })).not.toBeInTheDocument()
  })

  it('the questions notice says to answer from the CLI', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items/CB-6`, () =>
        HttpResponse.json({ ...fixtures.items.needs_attention, waiting_for: { kind: 'consolidation', step_id: 'q', role: 'member' } }),
      ),
    )
    renderApp(null, { route: `/p/${REPO}/items/CB-6`, routes })
    expect(
      await screen.findByText("It's waiting for answers to its questions, which the app can't take yet: answer them from the CLI.", {
        exact: false,
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /project setup/i })).not.toBeInTheDocument()
  })
})
