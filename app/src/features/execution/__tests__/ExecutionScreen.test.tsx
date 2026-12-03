import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatUsd } from '@/shell/format'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import ExecutionScreen from '../ExecutionScreen'

vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value: string }) => <pre data-testid="monaco">{value}</pre>,
  loader: { config: () => {} },
}))
vi.mock('@/lib/monaco', () => ({ JSON_THEME: 'test', YAML_THEME: 'test', defineThemes: () => {} }))

const REPO = 'billing-engine-v2'
const gateItem = fixtures.items.needs_attention

function open(key: string) {
  return renderApp(<ExecutionScreen />, { route: `/p/${REPO}/items/${key}`, path: '/p/:repo/items/:key' })
}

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

/** CB-6's run: the gate fixture, under CB-6's run id. */
function serveGateRun() {
  server.use(
    http.get(`${DEMO_URL}/runs/${gateItem.run_id}`, () => HttpResponse.json({ ...fixtures.runGate, id: gateItem.run_id })),
  )
}

function captureGate() {
  const bodies: unknown[] = []
  server.use(
    http.post(`${DEMO_URL}/repos/:repo/work-items/:key/gate`, async ({ request }) => {
      bodies.push(await request.json())
      return HttpResponse.json(gateItem)
    }),
  )
  return bodies
}

function asMember() {
  server.use(http.get(`${DEMO_URL}/me`, () => HttpResponse.json({ ...fixtures.me, admin: false, repos: { [REPO]: 'member' } })))
}

afterEach(() => vi.restoreAllMocks())

describe('ExecutionScreen: completed', () => {
  it('shows the header, metrics and the verification scores with the placeholder badge', async () => {
    open('CB-1')
    expect(await screen.findByRole('heading', { level: 1, name: 'Prorate plan upgrades mid-cycle' })).toBeInTheDocument()
    expect(screen.getByText('HITL Gate Passed')).toBeInTheDocument()
    expect(screen.getByText(formatUsd(fixtures.items.completed.cost_usd))).toBeInTheDocument()
    const evidence = screen.getByRole('complementary', { name: 'Verification evidence' })
    expect(within(evidence).getByText('Test execution matrix')).toBeInTheDocument()
    expect(within(evidence).getByText('56')).toBeInTheDocument()
    expect(within(evidence).getAllByText('Placeholder')).toHaveLength(3)
    // security_lint is a pass count like the other rows
    const lint = fixtures.items.completed.scores!.tests.security_lint
    const row = within(evidence).getByRole('rowheader', { name: 'Security / Lint' }).closest('tr')!
    expect(row).toHaveTextContent(`${lint.passed} / ${lint.total}`)
  })

  it('orders the stepper from the workflow definition, with statuses', async () => {
    const user = userEvent.setup()
    open('CB-1')
    const nav = await screen.findByRole('navigation', { name: 'Pipeline' })
    await waitFor(() => expect(within(nav).getAllByRole('heading')).toHaveLength(5))
    // A finished run starts with every stage collapsed to its status; each opens on click.
    const stages = within(nav).getAllByRole('region')
    expect(stages.map((r) => r.dataset.stageStatus)).toEqual(['completed', 'completed', 'completed', 'completed', 'completed'])
    expect(within(nav).queryByRole('button', { name: 'specify, completed' })).not.toBeInTheDocument()
    for (const h of within(nav).getAllByRole('heading')) await user.click(within(h).getByRole('button'))
    const steps = within(nav)
      .getAllByRole('button')
      .filter((b) => b.dataset.step)
      .map((b) => [b.dataset.step, b.dataset.status])
    expect(steps.slice(0, 6)).toEqual([
      ['constitution-run', 'skipped'],
      ['specify', 'completed'],
      ['clarify-run', 'completed'],
      ['clarify-gate', 'completed'],
      ['plan', 'completed'],
      ['find-skills', 'completed'],
    ])
    expect(steps.at(-1)).toEqual(['converged-check', 'completed'])
  })

  it("clicking a step shows its log lines and changed files", async () => {
    const user = userEvent.setup()
    open('CB-1')
    await user.click(await screen.findByRole('button', { name: /1\. specify & clarify/ }))
    const specify = await screen.findByRole('button', { name: 'specify, completed' })
    await user.click(specify)
    expect(specify).toHaveAttribute('aria-current', 'step')
    const log = await screen.findByRole('log', { name: 'Log of specify' })
    expect(await within(log).findByText('Reading the request and the codebase to scope the feature.')).toBeInTheDocument()
    expect(within(log).getByText('Read README.md')).toBeInTheDocument()
    const panel = screen.getByRole('region', { name: 'Step log: specify' })
    expect(await within(panel).findByText('specs/001-when-customer-upgrades-plan/spec.md')).toBeInTheDocument()
    await user.click(within(panel).getByRole('button', { name: 'Close the step log' }))
    await waitFor(() => expect(screen.queryByRole('log')).not.toBeInTheDocument())
  })

  it('opens the traceability sheet with the run events as JSON', async () => {
    const user = userEvent.setup()
    open('CB-1')
    await user.click(await screen.findByRole('button', { name: 'View Traceability JSON' }))
    const dialog = await screen.findByRole('dialog', { name: 'Traceability JSON' })
    const json = await within(dialog).findByTestId('monaco')
    await waitFor(() => expect(json.textContent).toContain('"type": "run_created"'))
  })

  it('shows the audit trail', async () => {
    open('CB-1')
    expect(await screen.findByText('Answered the gate: approve')).toBeInTheDocument()
    expect(screen.getByText('“Clarifications match what finance asked for.”')).toBeInTheDocument()
  })
})

describe('ExecutionScreen: not completed', () => {
  it('hides the scores while the item is started', async () => {
    open('CB-4')
    expect(await screen.findByRole('heading', { level: 1, name: 'Usage-based billing for API calls' })).toBeInTheDocument()
    expect(screen.queryByText('Placeholder')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: 'Verification evidence' })).not.toBeInTheDocument()
  })

  it('abort needs a reason', async () => {
    const user = userEvent.setup()
    const bodies: unknown[] = []
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/work-items/:key/abort`, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json(fixtures.items.started)
      }),
    )
    open('CB-4')
    await screen.findByRole('button', { name: 'Abort…' })
    // Enabled once the roles load (the Tip wrapper goes, so query again).
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abort…' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Abort…' }))
    const dialog = await screen.findByRole('dialog', { name: 'Abort CB-4?' })
    await user.click(within(dialog).getByRole('button', { name: 'Abort CB-4' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Give a reason')
    expect(bodies).toEqual([])
    await user.type(within(dialog).getByRole('textbox', { name: /Reason/ }), 'Wrong spec')
    await user.click(within(dialog).getByRole('button', { name: 'Abort CB-4' }))
    await waitFor(() => expect(bodies).toEqual([{ reason: 'Wrong spec' }]))
  })

  it('shows the reason callout of a buggy item with Relaunch', async () => {
    open('CB-12')
    expect(await screen.findByText(fixtures.items.buggy.reason!)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Relaunch' })).toBeInTheDocument()
  })
})

describe('ExecutionScreen: actions (the shared rules)', () => {
  const header = async () => {
    await screen.findByRole('heading', { level: 1 })
    // Roles loaded: the verbs are enabled.
    await waitFor(() => expect(screen.getAllByRole('button').some((b) => !b.hasAttribute('disabled'))).toBe(true))
  }

  it('an aborted item is view only: no Abort, no Resume', async () => {
    open('CB-11')
    await header()
    expect(screen.queryByRole('button', { name: 'Abort…' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Retry|Relaunch|Start|Pause/ })).not.toBeInTheDocument()
  })

  it('an item a person paused offers Resume and Abort', async () => {
    open('CB-10')
    await header()
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Abort…' })).toBeInTheDocument()
  })

  it('a failed run offers Retry', async () => {
    open('CB-8')
    await header()
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument()
  })

  it('a refused start offers Start, never Retry', async () => {
    const refused = { ...fixtures.items.pending, key: 'CB-30', id: 'CB-30', status: 'needs_attention', start_error: 'No test command', reason: 'No test command' }
    server.use(http.get(`${DEMO_URL}/repos/:repo/work-items/CB-30`, () => HttpResponse.json(refused)))
    open('CB-30')
    await header()
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Abort…' })).not.toBeInTheDocument()
  })

  it('a pending item offers Start, Edit and Delete…; deleting confirms, then goes to the dashboard', async () => {
    const pending = fixtures.items.pending
    const deleted: string[] = []
    server.use(
      http.delete(`${DEMO_URL}/repos/:repo/work-items/:key`, ({ params }) => {
        deleted.push(String(params.key))
        return new HttpResponse(null, { status: 204 })
      }),
    )
    const user = userEvent.setup()
    const { router } = open(pending.key)
    await header()
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Delete…' }))
    const dialog = await screen.findByRole('dialog', { name: `Delete ${pending.key}?` })
    await user.click(within(dialog).getByRole('button', { name: `Delete ${pending.key}` }))
    await waitFor(() => expect(deleted).toEqual([pending.key]))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}`))
  })
})

describe('ExecutionScreen: gate (4b)', () => {
  it('approve posts the choice and the note', async () => {
    serveGateRun()
    const bodies = captureGate()
    const user = userEvent.setup()
    open('CB-6')
    const banner = await screen.findByRole('region', { name: 'Gate review' })
    expect(await within(banner).findByText('on_reject: abort')).toBeInTheDocument()
    await waitFor(() => expect(within(banner).getByRole('textbox', { name: /Clarification override/ })).toBeEnabled())
    await user.type(within(banner).getByRole('textbox', { name: /Clarification override/ }), 'Use the ECB rate')
    await user.click(within(banner).getByRole('button', { name: 'Approve & Plan' }))
    await waitFor(() => expect(bodies).toEqual([{ choice: 'approve', note: 'Use the ECB rate' }]))
    // the gate step is highlighted in the stepper
    const nav = screen.getByRole('navigation', { name: 'Pipeline' })
    await waitFor(() => expect(within(nav).getByRole('button', { name: 'clarify-gate, paused' })).toBeInTheDocument())
  })

  it('reject posts choice reject', async () => {
    serveGateRun()
    const bodies = captureGate()
    const user = userEvent.setup()
    open('CB-6')
    const banner = await screen.findByRole('region', { name: 'Gate review' })
    await waitFor(() => expect(within(banner).getByRole('button', { name: 'Reject (Abort)' })).toBeEnabled())
    await user.click(within(banner).getByRole('button', { name: 'Reject (Abort)' }))
    await waitFor(() => expect(bodies).toEqual([{ choice: 'reject' }]))
  })

  it('a Member gets disabled buttons with the role reason', async () => {
    serveGateRun()
    asMember()
    const user = userEvent.setup()
    open('CB-6')
    const banner = await screen.findByRole('region', { name: 'Gate review' })
    // Roles loaded: a Member may work (Abort… is enabled) but not approve.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Abort…' })).toBeEnabled())
    const approve = within(banner).getByRole('button', { name: 'Approve & Plan' })
    expect(approve).toBeDisabled()
    expect(within(banner).getByRole('button', { name: 'Reject (Abort)' })).toBeDisabled()
    await user.hover(approve.parentElement!)
    expect((await screen.findAllByText('Approving needs the Tech lead role on billing-engine-v2')).length).toBeGreaterThan(0)
  })
})

describe('ExecutionScreen: mobile', () => {
  it('shows the sticky gate bar and no terminal', async () => {
    mockViewport(true)
    serveGateRun()
    open('CB-6')
    expect(await screen.findByRole('link', { name: `Back to ${REPO}` })).toHaveTextContent('CB-6')
    expect(screen.getByRole('button', { name: 'Approve & Plan' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reject (Abort)' })).toBeInTheDocument()
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'View Traceability JSON' })).not.toBeInTheDocument()
    expect(screen.queryByText('Placeholder')).not.toBeInTheDocument()
  })

  it("doesn't open the event stream (no log on mobile)", async () => {
    const started = fixtures.items.started
    const streams: string[] = []
    server.use(
      http.get(`${DEMO_URL}/runs/${started.run_id}`, () =>
        HttpResponse.json({ ...fixtures.runCompleted, id: started.run_id, status: 'running', ended_at: null }),
      ),
      http.get(`${DEMO_URL}/runs/:run/events`, ({ request }) => {
        if (request.headers.get('Accept')?.includes('text/event-stream')) streams.push(request.url)
        return new HttpResponse(null, { status: 204 })
      }),
    )
    mockViewport(true)
    open(started.key)
    expect(await screen.findByRole('link', { name: `Back to ${REPO}` })).toBeInTheDocument()
    await screen.findByRole('button', { name: 'Pause' })
    await new Promise((r) => setTimeout(r, 50))
    expect(streams).toEqual([])
  })

  it('shows the scores of a completed item', async () => {
    mockViewport(true)
    open('CB-1')
    expect((await screen.findAllByText('Placeholder')).length).toBe(3)
    expect(screen.queryByRole('log')).not.toBeInTheDocument()
  })
})

