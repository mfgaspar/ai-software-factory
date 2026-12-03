import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { Outlet } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkItem } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { demoServer, renderApp } from '@/test/render'
import { tourTarget } from '../target'
import { TourProvider, useTour, type TourStart, type TourStep } from '../TourProvider'

const header: TourStep = {
  target: 'item-header',
  title: 'Look here first',
  why: 'It says what this item is.',
}
const start: TourStep = {
  target: 'primary-action',
  title: 'Click Start',
  why: 'Nothing runs until you do.',
}
const missing: TourStep = {
  target: 'gate-review',
  title: 'Review the gate',
  why: 'Gone by now.',
}

let tour: TourStart

function Launcher() {
  const { start: begin, active } = useTour()
  return (
    <>
      <button onClick={() => begin(tour)}>Launch</button>
      <span>{active ? 'touring' : 'idle'}</span>
    </>
  )
}

function Item() {
  return (
    <div>
      <button {...tourTarget('item-header')}>Header</button>
      <button {...tourTarget('primary-action')}>Start</button>
    </div>
  )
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
      { path: '/audit', element: <p>Audit</p> },
      { path: '/p/:repo/items/:key', element: <Item /> },
    ],
  },
]

function setup(t: TourStart, opts: { fakeTimers?: boolean } = {}) {
  tour = t
  const user = userEvent.setup(opts.fakeTimers ? { advanceTimers: vi.advanceTimersByTime } : {})
  const app = renderApp(null, {
    route: '/?since=30d',
    routes,
    servers: [demoServer, { ...demoServer, id: 'srv_other' }],
  })
  return { user, ...app }
}

afterEach(() => vi.useRealTimers())

describe('tour engine', () => {
  it('walks the steps with Next and Back, and Esc exits', async () => {
    const { user, router } = setup({
      repo: 'app',
      key: 'CB-1',
      steps: [header, start],
    })
    const launch = screen.getByRole('button', { name: 'Launch' })
    await user.click(launch)
    const card = await screen.findByRole('dialog', { name: 'Look here first' })
    expect(router.state.location.pathname).toBe('/p/app/items/CB-1')
    expect(router.state.location.search).toBe('?since=30d')
    expect(card).toHaveTextContent('1 of 2')
    expect(card).toHaveTextContent('It says what this item is.')
    await waitFor(() => expect(card).toContainElement(document.activeElement as HTMLElement))
    await user.click(within(card).getByRole('button', { name: 'Next' }))
    const second = await screen.findByRole('dialog', { name: 'Click Start' })
    expect(second).toHaveTextContent('2 of 2')
    expect(within(second).getByRole('button', { name: 'Finish' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('dialog', { name: 'Look here first' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('idle')).toBeInTheDocument()
    await waitFor(() => expect(launch).toHaveFocus())
  })

  it('skips a step whose target never appears', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const { user } = setup({ repo: 'app', key: 'CB-1', steps: [missing, start] }, { fakeTimers: true })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('button', { name: 'Header' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    act(() => vi.advanceTimersByTime(2000))
    expect(await screen.findByRole('dialog', { name: 'Click Start' })).toBeInTheDocument()
  })

  it('ends with a note when no target is left', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const gone: TourStep = { ...missing, target: 'gate-note' }
    const { user } = setup({ repo: 'app', key: 'CB-1', steps: [missing, gone] }, { fakeTimers: true })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('button', { name: 'Header' })
    act(() => vi.advanceTimersByTime(2000))
    act(() => vi.advanceTimersByTime(2000))
    expect(await screen.findByText('This item has changed since. Nothing to show.')).toBeInTheDocument()
  })

  it('moves on when the live item changes', async () => {
    const base = fixtures.workItems.find((i) => i.key === 'CB-1')!
    let calls = 0
    server.use(
      http.get(`${DEMO_URL}/repos/app/work-items/CB-1`, () =>
        HttpResponse.json({
          audit: [],
          ...base,
          status: calls++ === 0 ? 'pending' : 'started',
        }),
      ),
    )
    const step: TourStep = {
      ...start,
      advanceWhen: (i: WorkItem) => i.status !== 'pending',
    }
    const { user, queryClient } = setup({
      repo: 'app',
      key: 'CB-1',
      steps: [step],
    })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('dialog', { name: 'Click Start' })
    await act(() => queryClient.refetchQueries())
    expect(await screen.findByText(/Done\./)).toBeInTheDocument()
    expect(screen.getByText('Done. Nothing else needs you.')).toBeInTheDocument()
  })

  it('offers the next item when more need you', async () => {
    const next: TourStart = { repo: 'app', key: 'CB-2', steps: [start] }
    const later: TourStart = { repo: 'app', key: 'CB-3', steps: [start] }
    const { user, router } = setup({
      repo: 'app',
      key: 'CB-1',
      steps: [header],
      remaining: () => [next, later],
    })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await user.click(
      within(await screen.findByRole('dialog', { name: 'Look here first' })).getByRole('button', { name: 'Finish' }),
    )
    expect(await screen.findByText('Done. 2 more need you.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next item' }))
    expect(await screen.findByRole('dialog', { name: 'Click Start' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/p/app/items/CB-2')
    await user.click(screen.getByRole('button', { name: 'Finish' }))
    expect(await screen.findByText('Done. 1 more need you.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('opens the item and ends quietly when there are no steps', async () => {
    const { user, router } = setup({ repo: 'app', key: 'CB-1', steps: [] })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/app/items/CB-1'))
    expect(screen.getByText('idle')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('ends when you leave the item', async () => {
    const { user, router } = setup({
      repo: 'app',
      key: 'CB-1',
      steps: [header, start],
    })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('dialog', { name: 'Look here first' })
    await act(() => router.navigate('/audit'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('idle')).toBeInTheDocument()
  })

  it('ends when the active server changes', async () => {
    const { user, store } = setup({
      repo: 'app',
      key: 'CB-1',
      steps: [header, start],
    })
    await user.click(screen.getByRole('button', { name: 'Launch' }))
    await screen.findByRole('dialog', { name: 'Look here first' })
    act(() => store.setActive('srv_other'))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.getByText('idle')).toBeInTheDocument()
  })
})
