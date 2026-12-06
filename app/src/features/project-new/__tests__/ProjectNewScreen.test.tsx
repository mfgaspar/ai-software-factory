import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrainstormMessage, BrainstormStatus, ClarityQuestion, ClarityStatus, Repo } from '@/api/types'
import { withAttachments } from '@/features/project-new/BrainstormPanel'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { clarityGate } from '../clarity'
import { loadMeta } from '../projectMeta'

const REPO = 'billing-engine-v2'
const u = (p: string) => `${DEMO_URL}${p}`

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

afterEach(() => {
  vi.restoreAllMocks()
  window.localStorage.clear()
})

beforeEach(() => {
  server.use(
    http.get(u('/repos/:repo/foundation/documents'), () => HttpResponse.json({
      working: [],
      published: [],
      published_commit: null,
    })),
    http.get(u('/repos/:repo/foundation/documents/content'), ({ request }) => {
      const path = new URL(request.url).searchParams.get('path') ?? ''
      return HttpResponse.json({ path, text: `# ${path}`, size: path.length + 2 })
    }),
  )
})

const newRepo = (name: string, extra: Partial<Repo> = {}): Repo => ({
  ...fixtures.repos[0],
  id: `repo_${name}`,
  name,
  path: `/srv/${name}`,
  ...extra,
})

/** POST /repos records the body; GET /repos/{name} then knows the new repo. */
function serveCreate() {
  const bodies: unknown[] = []
  let created: Repo | null = null
  server.use(
    http.post(u('/repos'), async ({ request }) => {
      const body = (await request.json()) as { name: string; url?: string }
      bodies.push(body)
      created = newRepo(body.name, body.url ? { origin_url: body.url } : {})
      return HttpResponse.json(created, { status: 201 })
    }),
    http.get(u('/repos/:repo'), ({ params }) =>
      created && params.repo === created.name
        ? HttpResponse.json(created)
        : HttpResponse.json(fixtures.repos.find((r) => r.name === params.repo) ?? { detail: 'nope' }, {
            status: fixtures.repos.some((r) => r.name === params.repo) ? 200 : 404,
          }),
    ),
  )
  return bodies
}

const clarity = (patch: Partial<ClarityStatus>): ClarityStatus => ({ ...structuredClone(fixtures.clarity), ...patch })
const PASS = { result: 'PASS', incomplete: 0, fingerprint: 'f', run_id: 'run_v', at: '2026-11-27T10:00:00Z', current: true }

describe('New project, step 1 metadata', () => {
  it('marks step 1 as the current step', async () => {
    renderApp(null, { route: '/new-project' })
    const steps = await screen.findByRole('navigation', { name: 'New project steps' })
    const current = within(steps).getAllByRole('listitem').find((li) => li.getAttribute('aria-current') === 'step')
    expect(current).toHaveTextContent('Project & Fidelity Foundation')
  })

  it('switches the repository target input and keeps the name', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    const name = await screen.findByLabelText(/Project Name/)
    await user.type(name, 'shop')
    expect(screen.getByLabelText('Path on the server')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Git URL' }))
    expect(screen.queryByLabelText('Path on the server')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Git URL')).toBeInTheDocument()
    expect(screen.getByLabelText(/Project Name/)).toHaveValue('shop')
  })

  it('adds and removes stack tag chips', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    const tags = await screen.findByLabelText('Stack Tags')
    await user.type(tags, 'python{Enter}fastapi,')
    expect(screen.getByRole('button', { name: 'Remove tag python' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Remove tag python' }))
    expect(screen.queryByRole('button', { name: 'Remove tag python' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Remove tag fastapi' })).toBeInTheDocument()
  })

  it('creates the project from a server path: posts {path, name} and keeps the tags locally', async () => {
    const bodies = serveCreate()
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/new-project' })
    await user.type(await screen.findByLabelText(/Project Name/), 'shop')
    await user.type(screen.getByLabelText('Path on the server'), '/srv/shop')
    await user.type(screen.getByLabelText('Stack Tags'), 'go{Enter}')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(bodies).toEqual([{ path: '/srv/shop', name: 'shop' }]))
    await waitFor(() => expect(router.state.location.search).toBe('?repo=shop'))
    expect(loadMeta('srv_demo', 'shop').tags).toEqual(['go'])
  })

  it('creates the project from a git URL: posts {url, name}', async () => {
    const bodies = serveCreate()
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    await user.type(await screen.findByLabelText(/Project Name/), 'shop')
    await user.click(screen.getByRole('radio', { name: 'Git URL' }))
    await user.type(screen.getByLabelText('Git URL'), 'https://example.com/shop.git')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(bodies).toEqual([{ url: 'https://example.com/shop.git', name: 'shop' }]))
  })

  it('new_projects_always_start_in_brainstorm', async () => {
    serveCreate()
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    await user.type(await screen.findByLabelText(/Project Name/), 'shop')
    await user.type(screen.getByLabelText('Path on the server'), '/srv/shop')
    await user.click(screen.getByRole('button', { name: 'Create project' }))

    expect(await screen.findByRole('region', { name: 'Brainstorm' })).toBeVisible()
    expect(screen.queryByRole('switch', { name: 'Enable Clarity' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip Clarity/ })).not.toBeInTheDocument()
  })

  it('starts_clarity_after_summary_approval_in_both_entry_points', async () => {
    const bodies: unknown[] = []
    server.use(
      http.post(u(`/repos/${REPO}/brainstorm`), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ run_id: `run_${bodies.length}`, status: 'running', warnings: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()

    for (const route of [`/new-project?repo=${REPO}`, `/p/${REPO}/foundation`]) {
      const { unmount } = renderApp(null, { route })
      const panel = await screen.findByRole('region', { name: 'Brainstorm' })
      await user.type(within(panel).getByRole('textbox', { name: 'Opening message' }), 'Add invoicing')
      await user.click(within(panel).getByRole('button', { name: 'Start Brainstorming' }))
      await waitFor(() => expect(bodies).toHaveLength(route.startsWith('/new-project') ? 1 : 2))
      unmount()
    }

    expect(bodies).toEqual([
      { message: 'Add invoicing', by: 'local', then_clarity: true },
      { message: 'Add invoicing', by: 'local', then_clarity: true },
    ])
  })

  it('removes_manual_clarity_switches', async () => {
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    await screen.findByRole('region', { name: 'Brainstorm' })
    expect(screen.queryByRole('switch', { name: /Clarity/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Start Clarity$/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip Clarity/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Continue to Backlog Sync/ })).toBeDisabled()
  })

  it('shows the server refusal inline', async () => {
    server.use(http.post(u('/repos'), () => HttpResponse.json({ detail: 'Not a git repo: /nope' }, { status: 422 })))
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    await user.type(await screen.findByLabelText(/Project Name/), 'shop')
    await user.type(screen.getByLabelText('Path on the server'), '/nope')
    await user.click(screen.getByRole('button', { name: 'Create project' }))
    expect(await screen.findAllByText('Not a git repo: /nope')).not.toHaveLength(0)
  })

  it('needs Admin to create a project', async () => {
    server.use(http.get(u('/me'), () => HttpResponse.json({ ...fixtures.me, admin: false, repos: { [REPO]: 'superuser' } })))
    renderApp(null, { route: '/new-project' })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create project' })).toBeDisabled())
  })

  it('Save & Exit goes home before the project exists', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/new-project' })
    await user.click(await screen.findByRole('button', { name: 'Save & Exit' }))
    await waitFor(() => expect(router.state.location.pathname).not.toBe('/new-project'))
  })

  it('shows the mobile empty state', async () => {
    mockViewport(true)
    renderApp(null, { route: '/new-project' })
    expect(await screen.findByText('Create projects from the desktop app or a wider window')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Project Name/)).not.toBeInTheDocument()
  })
})

describe('Clarity gate', () => {
  it('reads merged from a current PASS plus build.ok', () => {
    expect(clarityGate(clarity({ started: false })).open).toBe(false)
    expect(clarityGate(clarity({ started: true, verdict: { ...PASS, result: 'FAIL', incomplete: 2 } })).missing).toMatch(/2 documents incomplete/)
    expect(clarityGate(clarity({ started: true, verdict: { ...PASS, current: false } })).open).toBe(false)
    const unmerged = clarity({
      started: true,
      verdict: PASS,
      build: { ok: false, warnings: [], problems: [{ message: 'Clarity is in progress on branch `clarity`.', fix: 'compose clarity merge' }] },
    })
    expect(clarityGate(unmerged)).toMatchObject({ open: false, passed: true, merged: false })
    expect(clarityGate(clarity({ started: true, verdict: PASS, build: { ok: true, warnings: [], problems: [] } }))).toMatchObject({ open: true, merged: true })
  })

  it('keeps Continue to Backlog Sync disabled until the verdict is PASS and merged', async () => {
    let status = clarity({
      started: true,
      documents: { 'goal/problem.md': 'complete', 'product/prd.md': 'complete' },
      verdict: PASS,
      build: { ok: false, warnings: [], problems: [{ message: 'Clarity is in progress on branch `clarity`.', fix: 'compose clarity merge' }] },
    })
    server.use(
      http.get(u('/repos/:repo/clarity'), () => HttpResponse.json(status)),
      http.post(u('/repos/:repo/clarity/merge'), () => {
        status = { ...status, build: { ok: true, warnings: [], problems: [] } }
        return HttpResponse.json({ merged: true })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const cont = await screen.findByRole('button', { name: /Continue to Backlog Sync/ })
    expect(cont).toBeDisabled()
    // Validate and merge starts collapsed
    await user.click(await screen.findByRole('button', { name: 'Fidelity Foundation actions' }))
    await user.click(await screen.findByRole('button', { name: 'Merge' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Continue to Backlog Sync/ })).toBeEnabled())
  })

  it('shows the pending reason when the merge is still pending', async () => {
    server.use(
      http.get(u('/repos/:repo/clarity'), () =>
        HttpResponse.json(clarity({ started: true, verdict: PASS, build: { ok: false, warnings: [], problems: [] } })),
      ),
      http.post(u('/repos/:repo/clarity/merge'), () =>
        HttpResponse.json(
          { detail: 'The clarity merge is still pending', merged: false, pending_reason: 'uncommitted changes under .clarity/' },
          { status: 409 },
        ),
      ),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    // Validate and merge starts collapsed
    await user.click(await screen.findByRole('button', { name: 'Fidelity Foundation actions' }))
    await user.click(await screen.findByRole('button', { name: 'Merge' }))
    expect(await screen.findByText(/Merge pending: uncommitted changes under \.clarity\//)).toBeInTheDocument()
  })
})

describe('Brainstorm and clarity panels', () => {
  const paused: BrainstormStatus = {
    ...structuredClone(fixtures.brainstorm),
    summary: { ...fixtures.brainstorm.summary, exists: true, status: 'draft', revision: 1, items: { G: 2, N: 1, A: 0, C: 1, D: 0, O: 1 } },
    active_run: { ...fixtures.runGate, id: 'run_bs', workflow_id: 'brainstorm', status: 'paused' },
    turn: 1,
  }
  const conversation: BrainstormMessage[] = [
    { turn: 1, from: 'person', by: 'local', text: 'A wishlist for signed-in users.', at: '2026-11-27T10:00:00Z' },
    { turn: 1, from: 'agent', text: 'Who will use it?', at: '2026-11-27T10:00:05Z' },
  ]

  function serveBrainstorm(status: BrainstormStatus = paused, messages: BrainstormMessage[] = conversation) {
    const sent: unknown[] = []
    server.use(
      http.get(u('/repos/:repo/brainstorm'), () => HttpResponse.json(status)),
      http.get(u('/repos/:repo/brainstorm/messages'), () => HttpResponse.json(messages)),
      http.get(u('/runs/:run/events'), () =>
        new HttpResponse('event: end\ndata: {"status":"paused"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
      ),
      http.post(u('/repos/:repo/brainstorm/messages'), async ({ request }) => {
        sent.push(await request.json())
        return HttpResponse.json({ run_id: 'run_bs', turn: 2 }, { status: 202 })
      }),
    )
    return sent
  }

  it('renders_fidelity_terms_in_empty_brainstorm_prompt', async () => {
    serveBrainstorm(paused, [])
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    expect(await screen.findByText(/design summary for Fidelity/)).toBeInTheDocument()
  })

  it('keeps_fidelity_status_in_new_project_workspace', async () => {
    serveBrainstorm()
    server.use(
      http.get(u('/repos/:repo/clarity'), () => HttpResponse.json(clarity({
        ...fixtures.clarity,
        started: true,
        active_run: {
          ...fixtures.runGate,
          id: 'run_clarity',
          workflow_id: 'clarity',
          status: 'running',
        },
      }))),
    )
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const status = await screen.findByRole('region', { name: 'Fidelity Foundation' })
    const pageHeader = screen.getByRole('heading', { name: REPO }).closest('header')
    expect(pageHeader).not.toBeNull()
    expect(pageHeader).not.toContainElement(status)
    expect(within(status).getByRole('heading', { name: 'Fidelity Foundation' })).toBeVisible()
  })

  it('shows the conversation and sends a message with Enter as {message, by}', async () => {
    const sent = serveBrainstorm()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await within(convo).findByText('Who will use it?')).toBeInTheDocument()
    expect(within(convo).getByText(/ARCHITECT AGENT/)).toBeInTheDocument()
    expect(within(convo).getByText(/^YOU/)).toBeInTheDocument()
    expect(convo.querySelector('.animate-spin')).not.toBeInTheDocument()
    expect(screen.getByText('Turn 1 · Your input is needed')).toBeInTheDocument()
    expect(screen.getByLabelText('Message')).toBeVisible()
    expect(within(convo).queryByRole('group', { name: 'Suggested responses' })).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Message'), 'Just the team.{Enter}')
    await waitFor(() => expect(sent).toEqual([{ message: 'Just the team.', by: 'local' }]))
  })

  it('renders_agent_messages_as_markdown', async () => {
    serveBrainstorm(paused, [
      conversation[0],
      { ...conversation[1], text: 'Choose **three roles**.' },
    ])
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await within(convo).findByText('three roles')).toBeInTheDocument()
    expect(within(convo).getByText('three roles').tagName).toBe('STRONG')
  })

  it('shows_grouped_clarity_questions_in_the_transcript', async () => {
    const question: ClarityQuestion = {
      id: 'Q-007',
      kind: 'gap',
      document: 'product/prd.md',
      question: 'How many user roles?',
      options: [],
      recommended: null,
      free_text: true,
      approver: null,
      answer: null,
    }
    server.use(
      http.get(u('/repos/:repo/clarity/questions'), () => HttpResponse.json([question])),
      http.get(u('/repos/:repo/clarity'), () => HttpResponse.json(clarity({
        ...fixtures.clarity,
        started: true,
        questions: { pending: 1, holding: 1, ids: ['Q-007'] },
      }))),
    )
    serveBrainstorm()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    const group = await within(convo).findByRole('group', { name: 'Question Q-007' })
    expect(within(group).getAllByText('How many user roles?')).not.toHaveLength(0)
    expect(screen.getAllByRole('heading', { name: 'Questions (1)' })).toHaveLength(1)
  })

  it('keeps_suggested_answers_editable_before_send', async () => {
    const sent = serveBrainstorm(paused, [
      conversation[0],
      {
        ...conversation[1],
        text: 'Which approach works best?\n\nOptions:\n- Internal tool\n- External service',
      },
    ])
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    await user.click(await within(convo).findByRole('button', { name: 'Internal tool' }))
    const message = screen.getByLabelText('Message')
    expect(message).toHaveValue('Internal tool')
    expect(sent).toEqual([])
    await user.type(message, ' for staff')
    expect(message).toHaveValue('Internal tool for staff')
    expect(sent).toEqual([])
  })

  it('shows the automatic handoff refusal and retries Clarity in the recorded mode', async () => {
    const bodies: unknown[] = []
    serveBrainstorm({
      ...paused,
      automatic_handoff: { status: 'failed', reason: 'preflight refused', mode: 'auto' },
    })
    server.use(
      http.post(u('/repos/:repo/clarity'), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ ...fixtures.runGate, run_id: 'clarity-run', warnings: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    expect(await screen.findByText('Automatic Fidelity start failed: preflight refused')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry automatic Fidelity handoff' }))
    await waitFor(() => expect(bodies).toEqual([{ mode: 'auto' }]))
  })

  it('shows marked brainstorm options as editable message choices', async () => {
    const sent = serveBrainstorm(paused, [
      conversation[0],
      {
        turn: 1,
        from: 'agent',
        text: 'Which approach works best?\n\nOptions:\n- Internal tool\n- External service',
        at: '2026-11-27T10:00:05Z',
      },
    ])
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await within(convo).findByRole('button', { name: 'Internal tool' })).toBeInTheDocument()
    expect(within(convo).getByRole('button', { name: 'External service' })).toBeInTheDocument()
    expect(within(convo).queryByText(/Options:/)).not.toBeInTheDocument()
    const message = screen.getByLabelText('Message')
    expect(message).toBeVisible()

    await user.click(within(convo).getByRole('button', { name: 'Internal tool' }))
    expect(message).toHaveValue('Internal tool')
    expect(sent).toEqual([])

    await user.type(message, ' for staff')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(sent).toEqual([{ message: 'Internal tool for staff', by: 'local' }]))
  })

  it('does not treat ordinary and malformed option blocks as choices', async () => {
    serveBrainstorm(paused, [
      {
        turn: 1,
        from: 'person',
        by: 'local',
        text: 'I prefer:\n\nOptions:\n- Person suggestion',
        at: '2026-11-27T10:00:00Z',
      },
      {
        turn: 1,
        from: 'agent',
        text: 'Here are some thoughts.\n\nOptions:\n- Choice A\n- Choice B\nMore explanation.',
        at: '2026-11-27T10:00:05Z',
      },
      {
        turn: 2,
        from: 'agent',
        text: 'Consider this.\n\nOptions:\n- Valid-looking entry\nnot an option',
        at: '2026-11-27T10:00:10Z',
      },
    ])
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await within(convo).findByText(/Person suggestion/)).toBeInTheDocument()
    expect(within(convo).getByText(/Choice A/)).toBeInTheDocument()
    expect(within(convo).getByText(/Valid-looking entry/)).toBeInTheDocument()
    expect(within(convo).getByText(/not an option/)).toBeInTheDocument()
    expect(within(convo).queryByRole('button', { name: 'Person suggestion' })).not.toBeInTheDocument()
    expect(within(convo).queryByRole('button', { name: 'Choice A' })).not.toBeInTheDocument()
    expect(within(convo).queryByRole('button', { name: 'Choice B' })).not.toBeInTheDocument()
    expect(within(convo).queryByRole('button', { name: 'Valid-looking entry' })).not.toBeInTheDocument()
  })

  it('shows_send_spinner_only_while_agent_is_responding', async () => {
    serveBrainstorm({
      ...paused,
      active_run: { ...paused.active_run!, status: 'running' },
    })
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(within(convo).getByText('Waiting for agent…')).toBeInTheDocument()
    expect(convo.querySelector('.animate-spin[aria-hidden="true"]')).toBeInTheDocument()
  })

  it('shows_waiting_for_user_without_spinner', async () => {
    serveBrainstorm()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await screen.findByText(/Your input is needed/)).toBeInTheDocument()
    expect(convo.querySelector('.animate-spin[aria-hidden="true"]')).not.toBeInTheDocument()
  })

  it.each([
    { status: 'running', expected: 'Waiting for agent…', spinner: true },
    { status: 'paused', expected: 'Your input is needed', spinner: false },
  ] as const)(
    'shows Clarity $status state when the Brainstorm run is completed',
    async ({ status, expected, spinner }) => {
      serveBrainstorm({
        ...paused,
        active_run: { ...paused.active_run!, status: 'completed' },
      })
      server.use(
        http.get(u('/repos/:repo/clarity'), () =>
          HttpResponse.json(clarity({
            ...fixtures.clarity,
            started: true,
            questions: { pending: 1, holding: 1, ids: ['Q-007'] },
            active_run: {
              ...fixtures.runGate,
              id: 'clarity-run',
              workflow_id: 'clarity',
              status,
            },
          })),
        ),
      )
      renderApp(null, { route: `/new-project?repo=${REPO}` })
      const convo = await screen.findByRole('list', { name: 'Conversation' })
      expect(
        await screen.findByText(expected, { selector: 'p[aria-live="polite"]' }),
      ).toBeInTheDocument()
      if (spinner) {
        expect(convo.querySelector('.animate-spin[aria-hidden="true"]')).toBeInTheDocument()
      } else {
        expect(convo.querySelector('.animate-spin[aria-hidden="true"]')).not.toBeInTheDocument()
      }
    },
  )

  it('stops_an_active_run_without_resetting_conversation', async () => {
    const stopped: string[] = []
    let resetCount = 0
    serveBrainstorm({
      ...paused,
      active_run: { ...paused.active_run!, status: 'running' },
    })
    server.use(
      http.post(u('/runs/:run/abort'), ({ params }) => {
        stopped.push(String(params.run))
        return HttpResponse.json({ ...fixtures.runGate, status: 'aborted' })
      }),
      http.post(u('/repos/:repo/brainstorm/reset'), () => {
        resetCount += 1
        return HttpResponse.json({ ...fixtures.runGate, run_id: 'new-run', warnings: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(await within(convo).findByText('Who will use it?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(stopped).toEqual(['run_bs']))
    expect(resetCount).toBe(0)
    expect(within(convo).getByText('Who will use it?')).toBeInTheDocument()
  })

  it('routes_clarity_composer_to_selected_free_text_question', async () => {
    const question: ClarityQuestion = {
      id: 'Q-007',
      kind: 'gap',
      document: 'product/prd.md',
      question: 'How many user roles?',
      options: [],
      recommended: null,
      free_text: true,
      approver: null,
      answer: null,
    }
    const bodies: unknown[] = []
    server.use(
      http.get(u('/repos/:repo/clarity/questions'), () => HttpResponse.json([question])),
      http.get(u('/repos/:repo/clarity'), () =>
        HttpResponse.json(clarity({
          ...fixtures.clarity,
          started: true,
          questions: { pending: 1, holding: 1, ids: ['Q-007'] },
          active_run: { ...fixtures.runGate, id: 'clarity-run', workflow_id: 'clarity', status: 'paused' },
        })),
      ),
      http.post(u('/repos/:repo/clarity/answers'), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ recorded: ['Q-007'], resumed_run: 'clarity-run' })
      }),
    )
    serveBrainstorm()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    await user.click(await within(convo).findByRole('button', { name: 'Answer in chat: Q-007' }))
    const composer = screen.getByLabelText('Answer to selected Fidelity question')
    await user.type(composer, 'Three roles')
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(bodies).toEqual([{ answers: { 'Q-007': 'Three roles' }, by: 'local', resume: true }]),
    )
  })

  it('keeps the selected Clarity composer disabled while the agent is working', async () => {
    const question: ClarityQuestion = {
      id: 'Q-007',
      kind: 'gap',
      document: 'product/prd.md',
      question: 'How many user roles?',
      options: [],
      recommended: null,
      free_text: true,
      approver: null,
      answer: null,
    }
    server.use(
      http.get(u('/repos/:repo/clarity/questions'), () => HttpResponse.json([question])),
      http.get(u('/repos/:repo/clarity'), () =>
        HttpResponse.json(clarity({
          ...fixtures.clarity,
          started: true,
          questions: { pending: 1, holding: 1, ids: ['Q-007'] },
          active_run: { ...fixtures.runGate, id: 'clarity-run', workflow_id: 'clarity', status: 'running' },
        })),
      ),
    )
    serveBrainstorm()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const convo = await screen.findByRole('list', { name: 'Conversation' })
    await user.click(await within(convo).findByRole('button', { name: 'Answer in chat: Q-007' }))
    expect(screen.getByLabelText('Answer to selected Fidelity question')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
  })

  it('hides_summary_approval_when_not_needed', async () => {
    serveBrainstorm({
      ...paused,
      summary: { ...paused.summary, status: 'approved', recorded: true, revising: false },
    })
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    await screen.findByRole('region', { name: 'Design summary' })
    expect(screen.queryByRole('button', { name: /Approve design summary/ })).not.toBeInTheDocument()
  })

  it('approves the design summary with the approval message', async () => {
    const sent = serveBrainstorm()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const card = await screen.findByRole('region', { name: 'Design summary' })
    expect(within(card).getByText('Draft')).toBeInTheDocument()
    expect(within(card).getByLabelText('Goals: 2')).toBeInTheDocument()
    expect(within(card).queryByText(/Approved by/)).not.toBeInTheDocument()
    expect(within(card).getByLabelText('Anti-goals: 0')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /Approve design summary/ }))
    await waitFor(() => expect(sent).toEqual([{ message: 'I approve the design summary.', by: 'local' }]))
  })

  it('renders approved summary metadata in a compact wrapping row', async () => {
    serveBrainstorm({
      ...paused,
      summary: {
        ...paused.summary,
        status: 'approved',
        recorded: true,
        revision: 1,
        approved_by: 'local',
        items: { G: 2, N: 0, A: 0, C: 1, D: 2, O: 1 },
      },
    })
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const card = await screen.findByRole('region', { name: 'Design summary' })
    expect(within(card).getByText('Approved')).toBeInTheDocument()
    expect(within(card).getByText('rev 1')).toBeInTheDocument()
    const approver = within(card).getByText('Approved by local')
    const items = within(card).getByRole('list', { name: 'Design summary items' })
    expect(items.parentElement).toHaveClass('flex-wrap')
    expect(items.parentElement).toContainElement(approver)
    for (const count of ['Goals: 2', 'Non-goals: 0', 'Anti-goals: 0', 'Constraints: 1', 'Decisions: 2', 'Open points: 1']) {
      expect(within(card).getByLabelText(count)).toBeInTheDocument()
    }
  })

  it('uploads attachments with the opening message and never sends them as sources', async () => {
    const bodies: unknown[] = []
    const uploads: number[] = []
    server.use(
      http.post(u('/repos/:repo/documents'), async ({ request }) => {
        uploads.push(((await request.text()).match(/name="files"/g) ?? []).length)
        return HttpResponse.json({ documents: [{ path: '.clarity/attachments/brief.md', size: 5 }] }, { status: 201 })
      }),
      http.post(u('/repos/:repo/brainstorm'), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ ...fixtures.runGate, run_id: 'run_bs', warnings: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    await user.upload(await screen.findByLabelText('Choose files'), new File(['brief'], 'brief.md', { type: 'text/markdown' }))
    expect(uploads).toEqual([])
    await user.type(screen.getByLabelText('Opening message'), 'A wishlist')
    await user.click(screen.getByRole('button', { name: 'Start Brainstorming' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(uploads).toEqual([1])
    expect(bodies[0]).toEqual({
      message: withAttachments('A wishlist', ['.clarity/attachments/brief.md']),
      by: 'local',
      then_clarity: true,
    })
    expect(bodies[0]).not.toHaveProperty('sources')
  })

  it('retries_a_failed_message_without_reuploading_attachments', async () => {
    serveBrainstorm()
    const uploads: number[] = []
    const messages: Record<string, unknown>[] = []
    server.use(
      http.post(u('/repos/:repo/documents'), async ({ request }) => {
        uploads.push(((await request.text()).match(/name="files"/g) ?? []).length)
        return HttpResponse.json({ documents: [{ path: '.clarity/attachments/spec.md', size: 6 }] }, { status: 201 })
      }),
      http.post(u('/repos/:repo/brainstorm/messages'), async ({ request }) => {
        messages.push((await request.json()) as Record<string, unknown>)
        if (messages.length === 1) return HttpResponse.json({ detail: 'temporary failure' }, { status: 500 })
        return HttpResponse.json({ run_id: 'run_bs', turn: 2 }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const folderFile = new File(['spec'], 'spec.md', { type: 'text/markdown' })
    Object.defineProperty(folderFile, 'webkitRelativePath', { value: 'research/spec.md' })
    await user.upload(await screen.findByLabelText('Choose folder'), folderFile)
    await user.type(screen.getByLabelText('Message'), 'Please review')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(messages).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    expect(uploads).toEqual([1])
    const attachedFiles = screen.getByRole('list', { name: 'Attached files' })
    expect(within(attachedFiles).getByText('.clarity/attachments/spec.md')).toBeInTheDocument()
    expect(within(attachedFiles).queryByText('research/spec.md')).not.toBeInTheDocument()
    expect(messages[0]).toEqual({
      message: withAttachments('Please review', ['.clarity/attachments/spec.md']),
      by: 'local',
    })
    expect(messages[0]).not.toHaveProperty('sources')

    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(messages).toHaveLength(2))
    expect(uploads).toEqual([1])
    expect(messages[1]).toEqual(messages[0])
  })

  it('lets_a_failed_message_remove_and_replace_uploaded_attachments_before_retry', async () => {
    serveBrainstorm()
    const uploads: number[] = []
    const messages: Record<string, unknown>[] = []
    server.use(
      http.post(u('/repos/:repo/documents'), async ({ request }) => {
        const count = ((await request.text()).match(/name="files"/g) ?? []).length
        uploads.push(count)
        const paths = uploads.length === 1
          ? ['.clarity/attachments/remove.md', '.clarity/attachments/keep.md']
          : ['.clarity/attachments/replacement.md']
        return HttpResponse.json({
          documents: paths.map((path) => ({ path, size: 6 })),
        }, { status: 201 })
      }),
      http.post(u('/repos/:repo/brainstorm/messages'), async ({ request }) => {
        messages.push((await request.json()) as Record<string, unknown>)
        if (messages.length === 1) return HttpResponse.json({ detail: 'temporary failure' }, { status: 500 })
        return HttpResponse.json({ run_id: 'run_bs', turn: 2 }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    await user.upload(await screen.findByLabelText('Choose files'), [
      new File(['remove'], 'remove.md', { type: 'text/markdown' }),
      new File(['keep'], 'keep.md', { type: 'text/markdown' }),
    ])
    await user.type(screen.getByLabelText('Message'), 'Please review')
    await user.click(screen.getByRole('button', { name: 'Send' }))

    await waitFor(() => expect(messages).toHaveLength(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled())
    await user.click(screen.getByRole('button', { name: 'Remove .clarity/attachments/remove.md' }))
    await user.upload(
      screen.getByLabelText('Choose files'),
      new File(['replacement'], 'replacement.md', { type: 'text/markdown' }),
    )

    const attachedFiles = screen.getByRole('list', { name: 'Attached files' })
    expect(within(attachedFiles).queryByText('.clarity/attachments/remove.md')).not.toBeInTheDocument()
    expect(within(attachedFiles).getByText('.clarity/attachments/keep.md')).toBeInTheDocument()
    expect(within(attachedFiles).getByText('replacement.md')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(messages).toHaveLength(2))
    expect(uploads).toEqual([2, 1])
    expect(messages[1]).toEqual({
      message: withAttachments('Please review', [
        '.clarity/attachments/keep.md',
        '.clarity/attachments/replacement.md',
      ]),
      by: 'local',
    })
  })

  it('answers clarity questions with the selected options', async () => {
    const questions: ClarityQuestion[] = [
      {
        id: 'Q-007',
        kind: 'gap',
        document: 'product/prd.md',
        question: 'How many user roles?',
        options: ['3 roles (PRD)', '2 roles (code)'],
        recommended: '3 roles (PRD)',
        free_text: true,
        approver: null,
        answer: null,
      },
      {
        id: 'Q-008',
        kind: 'approval',
        document: 'product/prd.md',
        question: 'Approve the PRD?',
        options: ['approve', 'reject'],
        recommended: null,
        free_text: false,
        approver: 'local',
        answer: null,
      },
    ]
    const bodies: unknown[] = []
    server.use(
      http.get(u('/repos/:repo/clarity/questions'), () => HttpResponse.json(questions)),
      http.post(u('/repos/:repo/clarity/answers'), async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ recorded: ['Q-007', 'Q-008'], resumed_run: null })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const q7 = await screen.findByRole('group', { name: 'Question Q-007' })
    expect(within(q7).getByText('Recommended')).toBeInTheDocument()
    await user.click(within(q7).getByRole('radio', { name: '2 roles (code)' }))
    const q8 = screen.getByRole('group', { name: 'Question Q-008' })
    expect(within(q8).getByText('Approver: local')).toBeInTheDocument()
    await user.click(within(q8).getByRole('radio', { name: 'approve' }))
    await user.click(screen.getByRole('button', { name: 'Submit answers (2)' }))
    await waitFor(() =>
      expect(bodies).toEqual([{ answers: { 'Q-007': '2 roles (code)', 'Q-008': 'approve' }, by: 'local', resume: true }]),
    )
  })
})
