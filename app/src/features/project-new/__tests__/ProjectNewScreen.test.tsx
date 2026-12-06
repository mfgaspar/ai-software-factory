import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConsolidationStatus, Repo, SessionItem, SessionView } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { consolidationGate } from '../consolidation'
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

const consolidation = (patch: Partial<ConsolidationStatus>): ConsolidationStatus => ({ ...structuredClone(fixtures.consolidation), ...patch })
const PASS = { result: 'PASS', incomplete: 0, fingerprint: 'f', run_id: 'run_v', at: '2026-11-27T10:00:00Z', current: true }

/** The session once Fidelity Consolidation passed: its closing card says merge next. */
function serveFinishedSession() {
  const base = fixtures.session as SessionView
  const closing: SessionItem = {
    id: 'itm_close',
    seq: 5,
    chapter: 2,
    kind: 'closing',
    at: '2026-12-06T10:00:00Z',
    by: null,
    run_id: 'run_fr',
    payload: { documents: [], verdict: 'PASS', next_step: 'merge' },
  }
  server.use(http.get(u('/repos/:repo/session'), () => HttpResponse.json({
    ...base,
    items: [...base.items, closing],
    state: { ...base.state, chapter: 'fidelity_consolidation', state: 'done' },
  })))
}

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

  it('new_projects_always_start_in_brainstorming', async () => {
    serveCreate()
    const user = userEvent.setup()
    renderApp(null, { route: '/new-project' })
    await user.type(await screen.findByLabelText(/Project Name/), 'shop')
    await user.type(screen.getByLabelText('Path on the server'), '/srv/shop')
    await user.click(screen.getByRole('button', { name: 'Create project' }))

    const brainstorming = await screen.findByRole('region', { name: 'Brainstorming' })
    expect(await within(brainstorming).findByRole('log', { name: 'Session thread' })).toBeVisible()
    expect(within(brainstorming).getByRole('textbox', { name: 'Message Compose' })).toBeVisible()
    expect(screen.queryByRole('switch', { name: 'Enable Fidelity Consolidation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip Fidelity Consolidation/ })).not.toBeInTheDocument()
  })

  it('both entry points open the same session', async () => {
    for (const route of [`/new-project?repo=${REPO}`, `/p/${REPO}/foundation`]) {
      const { unmount } = renderApp(null, { route })
      const brainstorming = await screen.findByRole('region', { name: 'Brainstorming' })
      expect(await within(brainstorming).findByText('We want a billing engine for invoices.')).toBeVisible()
      const composer = within(brainstorming).getByRole('textbox', { name: 'Message Compose' })
      await waitFor(() => expect(composer).toBeEnabled())
      unmount()
    }
  })

  it('removes_manual_consolidation_switches', async () => {
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    await screen.findByRole('log', { name: 'Session thread' })
    expect(screen.queryByRole('switch', { name: /Consolidation/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Start Fidelity Consolidation$/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip Fidelity Consolidation/ })).not.toBeInTheDocument()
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

describe('Fidelity Consolidation gate', () => {
  it('reads merged from a current PASS plus build.ok', () => {
    expect(consolidationGate(consolidation({ started: false })).open).toBe(false)
    expect(consolidationGate(consolidation({ started: true, verdict: { ...PASS, result: 'FAIL', incomplete: 2 } })).missing).toMatch(/2 documents incomplete/)
    expect(consolidationGate(consolidation({ started: true, verdict: { ...PASS, current: false } })).open).toBe(false)
    const unmerged = consolidation({
      started: true,
      verdict: PASS,
      build: { ok: false, warnings: [], problems: [{ message: 'Fidelity Consolidation is in progress on branch `consolidation`.', fix: 'compose consolidation merge' }] },
    })
    expect(consolidationGate(unmerged)).toMatchObject({ open: false, passed: true, merged: false })
    expect(consolidationGate(consolidation({ started: true, verdict: PASS, build: { ok: true, warnings: [], problems: [] } }))).toMatchObject({ open: true, merged: true })
  })

  it('keeps Continue to Backlog Sync disabled until the verdict is PASS and merged', async () => {
    let status = consolidation({
      started: true,
      documents: { 'goal/problem.md': 'complete', 'product/prd.md': 'complete' },
      verdict: PASS,
      build: { ok: false, warnings: [], problems: [{ message: 'Fidelity Consolidation is in progress on branch `consolidation`.', fix: 'compose consolidation merge' }] },
    })
    server.use(
      http.get(u('/repos/:repo/consolidation'), () => HttpResponse.json(status)),
      http.post(u('/repos/:repo/consolidation/merge'), () => {
        status = { ...status, build: { ok: true, warnings: [], problems: [] } }
        return HttpResponse.json({ merged: true })
      }),
    )
    serveFinishedSession()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const cont = await screen.findByRole('button', { name: /Continue to Backlog Sync/ })
    expect(cont).toBeDisabled()
    // Merge is the closing card's next step
    const card = await screen.findByRole('region', { name: 'Fidelity Consolidation finished' })
    const merge = within(card).getByRole('button', { name: 'Merge' })
    await waitFor(() => expect(merge).toBeEnabled())
    await user.click(merge)
    await waitFor(() => expect(screen.getByRole('button', { name: /Continue to Backlog Sync/ })).toBeEnabled())
  })

  it('shows the pending reason when the merge is still pending', async () => {
    server.use(
      http.get(u('/repos/:repo/consolidation'), () =>
        HttpResponse.json(consolidation({ started: true, verdict: PASS, build: { ok: false, warnings: [], problems: [] } })),
      ),
      http.post(u('/repos/:repo/consolidation/merge'), () =>
        HttpResponse.json(
          { detail: 'The consolidation merge is still pending', merged: false, pending_reason: 'uncommitted changes under .consolidation/' },
          { status: 409 },
        ),
      ),
    )
    serveFinishedSession()
    const user = userEvent.setup()
    renderApp(null, { route: `/new-project?repo=${REPO}` })
    const card = await screen.findByRole('region', { name: 'Fidelity Consolidation finished' })
    const merge = within(card).getByRole('button', { name: 'Merge' })
    await waitFor(() => expect(merge).toBeEnabled())
    await user.click(merge)
    expect(await screen.findByText(/Merge pending: uncommitted changes under \.consolidation\//)).toBeInTheDocument()
  })
})
