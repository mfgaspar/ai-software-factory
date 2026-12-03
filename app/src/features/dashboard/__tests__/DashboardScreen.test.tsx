import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatUsd } from '@/shell/format'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { TourProvider } from '@/features/advisory/tour/TourProvider'
import DashboardScreen from '../DashboardScreen'

const ROUTE = '/p/billing-engine-v2'
const render = (route = ROUTE) => renderApp(<TourProvider><DashboardScreen /></TourProvider>, { route, path: '/p/:repo' })

function mockViewport(mobile: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: mobile && query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList,
  )
}

/** Record POSTs to work item actions. */
function capturePosts() {
  const calls: { path: string; body: unknown }[] = []
  server.use(
    http.post(`${DEMO_URL}/repos/:repo/work-items/:key/:action`, async ({ request, params }) => {
      const text = await request.text()
      calls.push({ path: `${String(params.key)}/${String(params.action)}`, body: text ? JSON.parse(text) : null })
      return HttpResponse.json(fixtures.workItems.find((i) => i.key === params.key))
    }),
  )
  return calls
}

const table = () => screen.findByRole('table', { name: 'Work item queue' })
const kpis = () => screen.findByRole('radiogroup', { name: 'Work items by status' })

afterEach(() => vi.restoreAllMocks())

describe('DashboardScreen (desktop)', () => {
  it('renders the tab counts, spend and what needs you from the fixtures', async () => {
    render()
    expect(await screen.findByRole('heading', { level: 1, name: 'billing-engine-v2' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('tab', { name: /Pending\s*6/ })).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: /Needs Attention\s*4/ })).toBeInTheDocument()
    expect(screen.queryByRole('radiogroup', { name: 'Work items by status' })).not.toBeInTheDocument()
    expect(screen.getByTestId('repo-spend')).toHaveTextContent(formatUsd(fixtures.repoDashboard.spend_usd))
    expect(screen.getByRole('tab', { name: /All\s*19/ })).toHaveAttribute('aria-selected', 'true')

    const forYou = await screen.findByRole('region', { name: 'For you' })
    expect(within(forYou).getByRole('button', { name: 'Review Plan CB-6' })).toBeInTheDocument()
    expect(within(forYou).getByRole('button', { name: 'Retry CB-8' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Needs your attention' })).not.toBeInTheDocument()

    const rows = within(await table()).getAllByRole('row')
    await waitFor(() => expect(within(rows[0].closest('table')!).getAllByRole('row')).toHaveLength(fixtures.workItems.length + 1))
  })

  it('filters by clicking a status tab and keeps the date range in the URL', async () => {
    const user = userEvent.setup()
    const { router } = render(`${ROUTE}?since=30d`)
    await user.click(await screen.findByRole('tab', { name: /Started/ }))
    await waitFor(() => expect(router.state.location.search).toContain('status=started'))
    expect(router.state.location.search).toContain('since=30d')
    expect(screen.getByRole('tab', { name: /Started/ })).toHaveAttribute('aria-selected', 'true')
    const t = await table()
    await waitFor(() => expect(within(t).queryByText('Export orders to CSV')).not.toBeInTheDocument())
    expect(within(t).getByText('Usage-based billing for API calls')).toBeInTheDocument()
    expect(within(t).getByText('Duplicate refund when the Stripe webhook is retried')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: /^All/ }))
    await waitFor(() => expect(router.state.location.search).not.toContain('status='))
  })

  it('maps each status to its action in the table', async () => {
    render()
    const t = await table()
    expect(await within(t).findByRole('button', { name: 'Start CB-22' })).toBeInTheDocument()
    expect(within(t).getByRole('button', { name: 'Pause CB-4' })).toBeInTheDocument()
    expect(within(t).getByRole('button', { name: 'Review Plan CB-7' })).toBeInTheDocument()
    expect(within(t).getByRole('button', { name: 'Retry CB-9' })).toBeInTheDocument()
    expect(within(t).getByRole('button', { name: 'Resume CB-10' })).toBeInTheDocument()
    expect(within(t).getByRole('link', { name: 'View CB-11' })).toHaveAttribute('href', '/p/billing-engine-v2/items/CB-11')
    expect(within(t).getByRole('button', { name: 'Relaunch CB-13' })).toBeInTheDocument()
    expect(within(t).getByRole('link', { name: 'View CB-1' })).toBeInTheDocument()
    expect(within(t).getByText('paused by local')).toBeInTheDocument()
  })

  it('sorts queue columns ascending and descending when headers are clicked', async () => {
    const sortingItems = fixtures.workItems.slice(0, 4).map((item, index) => {
      const values = [
        {
          title: 'Zulu',
          type: 'bug',
          status: 'pending',
          current_step: null,
          cost_usd: 10,
          diff: { files: 1, added: 3, removed: 7 },
        },
        {
          title: 'Alpha',
          type: 'feature',
          status: 'pending',
          current_step: 'zeta',
          cost_usd: 2,
          diff: { files: 1, added: 1, removed: 1 },
        },
        {
          title: 'Alpha',
          type: 'bug',
          status: 'started',
          current_step: 'alpha',
          cost_usd: 2,
          diff: { files: 1, added: 8, removed: 2 },
        },
        {
          title: 'Mike',
          type: 'feature',
          status: 'completed',
          current_step: null,
          cost_usd: 5,
          diff: { files: 1, added: 4, removed: 3 },
        },
      ][index]
      return { ...item, ...values }
    })
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items`, () => HttpResponse.json(sortingItems)),
    )
    const user = userEvent.setup()
    render()
    const t = await table()
    await within(t).findByText('Zulu')
    const rowKeys = () => within(t).getAllByRole('row').slice(1).map((row) => row.getAttribute('data-key'))
    const column = (name: string) => within(t).getByRole('columnheader', { name, hidden: true })
    const sortBy = async (name: string) => user.click(within(column(name)).getByRole('button', { name, hidden: true }))

    expect(rowKeys()).toEqual(['CB-22', 'CB-21', 'CB-20', 'CB-19'])
    expect(column('Work Item')).not.toHaveAttribute('aria-sort')
    expect(column('Action').querySelector('button')).toBeNull()

    await sortBy('Type')
    expect(rowKeys()).toEqual(['CB-22', 'CB-20', 'CB-21', 'CB-19'])
    expect(column('Type')).toHaveAttribute('aria-sort', 'ascending')

    await sortBy('Status')
    expect(rowKeys()).toEqual(['CB-19', 'CB-22', 'CB-21', 'CB-20'])
    expect(column('Status')).toHaveAttribute('aria-sort', 'ascending')
    expect(column('Type')).not.toHaveAttribute('aria-sort')

    await sortBy('Workflow Stage')
    expect(rowKeys()).toEqual(['CB-20', 'CB-19', 'CB-22', 'CB-21'])
    expect(column('Workflow Stage')).toHaveAttribute('aria-sort', 'ascending')
    expect(within(t).getByText('queued')).toBeInTheDocument()
    expect(within(t).getByText('done')).toBeInTheDocument()

    await sortBy('Est. Cost')
    expect(rowKeys()).toEqual(['CB-21', 'CB-20', 'CB-19', 'CB-22'])
    expect(column('Est. Cost')).toHaveAttribute('aria-sort', 'ascending')

    await sortBy('Diff')
    expect(rowKeys()).toEqual(['CB-21', 'CB-19', 'CB-22', 'CB-20'])
    expect(column('Diff')).toHaveAttribute('aria-sort', 'ascending')

    await sortBy('Work Item')
    expect(rowKeys()).toEqual(['CB-21', 'CB-20', 'CB-19', 'CB-22'])
    expect(column('Work Item')).toHaveAttribute('aria-sort', 'ascending')
    await sortBy('Work Item')
    expect(rowKeys()).toEqual(['CB-22', 'CB-19', 'CB-21', 'CB-20'])
    expect(column('Work Item')).toHaveAttribute('aria-sort', 'descending')
  })

  it('searches by key or title on the server', async () => {
    const user = userEvent.setup()
    render()
    const t = await table()
    await within(t).findByText('Export orders to CSV')
    await user.type(screen.getByRole('searchbox', { name: 'Search work items' }), 'dunning')
    await waitFor(() => expect(within(t).queryByText('Export orders to CSV')).not.toBeInTheDocument())
    expect(within(t).getByText('Dunning emails for failed payments')).toBeInTheDocument()
  })

  it('Start calls POST …/start and confirms with a toast', async () => {
    const calls = capturePosts()
    const user = userEvent.setup()
    render()
    await user.click(await within(await table()).findByRole('button', { name: 'Start CB-22' }))
    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({ path: 'CB-22/start' })))
    expect(await screen.findByText('CB-22 started')).toBeInTheDocument()
  })

  it('Review Plan opens the gate modal and Approve sends the choice and note', async () => {
    const calls = capturePosts()
    const user = userEvent.setup()
    render()
    await user.click(await within(await table()).findByRole('button', { name: 'Review Plan CB-7' }))
    const dialog = await screen.findByRole('dialog', { name: 'Review plan · CB-7' })
    expect(
      await within(dialog).findByText(
        'Review the clarifications in specs/007-business-customers-can-upload/spec.md before planning.',
      ),
    ).toBeInTheDocument()
    // The step's real on_reject, from the workflow definition.
    expect(await within(dialog).findByText('on_reject: abort')).toBeInTheDocument()
    expect(within(dialog).getByRole('link', { name: 'Open full review →' })).toHaveAttribute(
      'href',
      '/p/billing-engine-v2/items/CB-7',
    )
    await user.type(within(dialog).getByRole('textbox', { name: /Note/ }), 'Use the ECB rate')
    await user.click(within(dialog).getByRole('button', { name: 'Approve & Plan' }))
    await waitFor(() =>
      expect(calls).toContainEqual({ path: 'CB-7/gate', body: { choice: 'approve', note: 'Use the ECB rate' } }),
    )
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it("maps another gate's own options and on_reject (install / reject, skip)", async () => {
    const cb7 = fixtures.workItems.find((i) => i.key === 'CB-7')!
    const waiting = { kind: 'gate', step_id: 'skills-gate', role: 'tech_lead' as const }
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items`, () =>
        HttpResponse.json(fixtures.workItems.map((i) => (i.key === 'CB-7' ? { ...i, waiting_for: waiting } : i))),
      ),
      http.get(`${DEMO_URL}/runs/${cb7.run_id}`, () =>
        HttpResponse.json({
          ...fixtures.runGate,
          waiting: { ...fixtures.runGate.waiting, step_id: 'skills-gate', options: ['reject', 'install'] },
        }),
      ),
    )
    const calls = capturePosts()
    const user = userEvent.setup()
    render()
    await user.click(await within(await table()).findByRole('button', { name: 'Review Plan CB-7' }))
    const dialog = await screen.findByRole('dialog', { name: 'Review plan · CB-7' })
    expect(await within(dialog).findByText('on_reject: skip')).toBeInTheDocument()
    expect(within(dialog).queryByText('on_reject: abort')).not.toBeInTheDocument()
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'install' })).toBeEnabled())
    expect(within(dialog).getByRole('button', { name: 'Reject (Abort)' })).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'install' }))
    await waitFor(() => expect(calls).toContainEqual({ path: 'CB-7/gate', body: { choice: 'install' } }))
  })

  it('offers Start, not Retry, for a refused start; no Abort or Resume once aborted', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/work-items`, () =>
        HttpResponse.json(
          fixtures.workItems.map((i) =>
            i.key === 'CB-21'
              ? { ...i, status: 'needs_attention', start_error: 'No test command', reason: 'No test command' }
              : i,
          ),
        ),
      ),
    )
    const user = userEvent.setup()
    render()
    const t = await table()
    expect(await within(t).findByRole('button', { name: 'Start CB-21' })).toBeInTheDocument()
    expect(within(t).queryByRole('button', { name: 'Retry CB-21' })).not.toBeInTheDocument()

    await user.click(within(t).getByRole('button', { name: 'More actions for CB-11' }))
    expect(await screen.findByRole('menuitem', { name: 'Inspect' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Abort…' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(within(t).queryByRole('button', { name: 'Resume CB-11' })).not.toBeInTheDocument()

    // A buggy item can still be aborted (its run failed).
    await user.click(within(t).getByRole('button', { name: 'More actions for CB-13' }))
    expect(await screen.findByRole('menuitem', { name: 'Abort…' })).toBeInTheDocument()
  })

  it('Abort needs a reason', async () => {
    const calls = capturePosts()
    const user = userEvent.setup()
    render()
    await user.click(await within(await table()).findByRole('button', { name: 'More actions for CB-4' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Abort…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Abort CB-4?' })
    await user.click(within(dialog).getByRole('button', { name: 'Abort CB-4' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give a reason to abort')
    expect(calls).toHaveLength(0)
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Wrong approach')
    await user.click(within(dialog).getByRole('button', { name: 'Abort CB-4' }))
    await waitFor(() => expect(calls).toContainEqual({ path: 'CB-4/abort', body: { reason: 'Wrong approach' } }))
  })

  it('offers Edit and Delete only on pending items; Delete asks first', async () => {
    let deleted = ''
    server.use(
      http.delete(`${DEMO_URL}/repos/:repo/work-items/:key`, ({ params }) => {
        deleted = String(params.key)
        return HttpResponse.json({ deleted: true })
      }),
    )
    const user = userEvent.setup()
    render()
    const t = await table()
    await user.click(await within(t).findByRole('button', { name: 'More actions for CB-1' }))
    expect(await screen.findByRole('menuitem', { name: 'Inspect' })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Delete…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Abort…' })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(within(t).getByRole('button', { name: 'More actions for CB-22' }))
    expect(await screen.findByRole('menuitem', { name: 'Edit' })).toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: 'Delete…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete CB-22?' })
    expect(deleted).toBe('')
    await user.click(within(dialog).getByRole('button', { name: 'Delete CB-22' }))
    await waitFor(() => expect(deleted).toBe('CB-22'))
  })

  it('a Member sees Approve disabled with the reason', async () => {
    server.use(
      http.get(`${DEMO_URL}/me`, () =>
        HttpResponse.json({ ...fixtures.me, admin: false, repos: { 'billing-engine-v2': 'member' } }),
      ),
    )
    const user = userEvent.setup()
    render()
    const t = await table()
    // Member may still work: Start is enabled.
    await waitFor(() => expect(within(t).getByRole('button', { name: 'Start CB-22' })).toBeEnabled())
    await user.click(within(t).getByRole('button', { name: 'Review Plan CB-7' }))
    const dialog = await screen.findByRole('dialog', { name: 'Review plan · CB-7' })
    expect(within(dialog).getByRole('button', { name: 'Approve & Plan' })).toBeDisabled()
    expect(within(dialog).getByRole('button', { name: 'Reject (Abort)' })).toBeDisabled()
    expect(within(dialog).getByText('Approving needs the Tech lead role on billing-engine-v2')).toBeInTheDocument()
  })
})

describe('DashboardScreen (mobile)', () => {
  it('renders the 2×3 status grid and work item cards, no table', async () => {
    mockViewport(true)
    const user = userEvent.setup()
    const { router } = render()
    const strip = await kpis()
    expect(within(strip).getAllByRole('radio')).toHaveLength(6)
    const needsAttention = within(strip).getByRole('radio', { name: /^Needs Attention/ })
    expect(needsAttention).toHaveClass('border-attention-ink')
    expect(await within(needsAttention).findByTestId('kpi-needs_attention')).toHaveClass('text-attention-ink')
    const cards = await screen.findByRole('list', { name: 'Work items' })
    expect(await within(cards).findByRole('button', { name: 'Pause Run CB-4' })).toBeInTheDocument()
    expect(within(cards).getByRole('link', { name: 'Review Clarifications CB-7' })).toHaveAttribute(
      'href',
      '/p/billing-engine-v2/items/CB-7',
    )
    expect(within(cards).getByRole('button', { name: 'Relaunch CB-13' })).toBeInTheDocument()
    expect(within(cards).getAllByText(/agent: auto/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /New \/ Import/ })).not.toBeInTheDocument()

    await user.click(within(strip).getByRole('radio', { name: /^Buggy/ }))
    await waitFor(() => expect(router.state.location.search).toContain('status=buggy'))
    await waitFor(() => expect(within(cards).queryByRole('button', { name: 'Pause Run CB-4' })).not.toBeInTheDocument())
  })
})
