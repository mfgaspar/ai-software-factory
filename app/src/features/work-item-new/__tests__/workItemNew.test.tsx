import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Me } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const NEW = `/p/${REPO}/new`

afterEach(() => vi.restoreAllMocks())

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

/** Capture the JSON body of a method+path, answering with `reply(body)`. */
function capture(method: 'post' | 'patch', path: string, reply: (body: Record<string, unknown>) => Response) {
  const bodies: Record<string, unknown>[] = []
  server.use(
    http[method](`${DEMO_URL}${path}`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>
      bodies.push(body)
      return reply(body)
    }),
  )
  return bodies
}

const created = (body: Record<string, unknown>, extra: object = {}) =>
  HttpResponse.json({ ...fixtures.items.pending, ...body, key: 'CB-42', id: 'CB-42', ...extra }, { status: 201 })

async function fillForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByRole('textbox', { name: /Title/ }), 'Wishlist')
  await user.type(screen.getByRole('textbox', { name: /Specification/ }), 'Customers can save products')
}

describe('Create tab', () => {
  it('requires a title and a spec', async () => {
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b))
    renderApp(null, { route: NEW })
    await user.click(await screen.findByRole('button', { name: 'Create & Queue' }))
    expect(await screen.findByText('Give it a title')).toBeInTheDocument()
    expect(screen.getByText(/Describe the work/)).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: /Title/ })).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('textbox', { name: /Specification/ })).toHaveAttribute('aria-invalid', 'true')
    expect(bodies).toHaveLength(0)
  })

  it('overlays Execution parameters in the Workflow row without expanding it', async () => {
    renderApp(null, { route: NEW })
    const workflow = await screen.findByRole('combobox', { name: 'Workflow' })
    const workflowField = workflow.parentElement
    const heading = await screen.findByRole('heading', { name: 'Execution parameters' })
    const panel = heading.parentElement?.parentElement

    expect(workflowField).toHaveClass('lg:col-start-1', 'lg:row-start-2')
    expect(panel?.parentElement).toHaveClass('lg:col-start-2', 'lg:row-start-2', 'lg:h-0')
    expect(panel).toHaveClass('lg:absolute', 'lg:top-6', 'lg:w-full')
  })

  it('shows the branch label, preselects the type default workflow and its inputs', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: NEW })
    const helper = await screen.findByTestId('type-helper')
    expect(helper).toHaveTextContent('feat/')
    const workflow = screen.getByRole('combobox', { name: 'Workflow' })
    expect(workflow).toHaveTextContent('Compose Build Automated Flow')
    expect(workflow).toHaveTextContent('(automated)')
    expect(await screen.findByRole('switch', { name: 'with_checklist' })).toBeInTheDocument()
    // The two switches that don't apply to a work item are gone.
    expect(screen.queryByRole('switch', { name: 'skip_clarify' })).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'with_constitution' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Bug' }))
    await waitFor(() => expect(screen.getByTestId('type-helper')).toHaveTextContent('fix/'))
    expect(screen.getByRole('combobox', { name: 'Workflow' })).toHaveTextContent('(bugfix)')
    // bugfix declares none of the pipeline switches.
    expect(screen.queryByRole('switch', { name: 'with_checklist' })).not.toBeInTheDocument()
  })

  it('starts from the project’s workflow for the type and sends none when it is kept', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/settings`, () =>
        HttpResponse.json({ ...fixtures.settingsRepo, feature_workflow: 'quick' }),
      ),
      http.get(`${DEMO_URL}/repos/:repo/workflows`, () =>
        HttpResponse.json(
          fixtures.workflows.map((w) => ({ ...w, work_item: ['automated', 'bugfix', 'quick'].includes(w.id) })),
        ),
      ),
    )
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b, { id: 'CB-44', key: 'CB-44', number: 44 }))
    renderApp(null, { route: NEW })
    await fillForm(user)
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Workflow' })).toHaveTextContent('(quick)'))
    await user.click(screen.getByRole('button', { name: 'Create & Queue' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).not.toHaveProperty('workflow') // the server applies the project's default
  })

  it('lists the work-item workflows and sends the one picked', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/workflows`, () =>
        HttpResponse.json(
          fixtures.workflows.map((w) => ({ ...w, work_item: ['automated', 'bugfix', 'quick'].includes(w.id) })),
        ),
      ),
    )
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b, { id: 'CB-43', key: 'CB-43', number: 43 }))
    renderApp(null, { route: NEW })
    await fillForm(user)
    await user.click(screen.getByRole('combobox', { name: 'Workflow' }))
    const options = await screen.findAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('(automated) · project default'),
      expect.stringContaining('(bugfix)'),
      expect.stringContaining('(quick)'),
    ])
    await user.click(options[2])
    await user.click(screen.getByRole('button', { name: 'Create & Queue' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toMatchObject({ type: 'feature', workflow: 'quick' })
  })

  it('Create & Queue posts the form and goes back to the dashboard', async () => {
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b))
    const { router } = renderApp(null, { route: `${NEW}?since=30d` })
    await fillForm(user)
    await user.click(screen.getByRole('combobox', { name: 'Priority' }))
    await user.click(await screen.findByRole('option', { name: 'P1 — High' }))
    await user.click(await screen.findByRole('switch', { name: 'with_checklist' }))
    await user.click(screen.getByRole('button', { name: 'Create & Queue' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}`))
    expect(router.state.location.search).toBe('?since=30d')
    expect(bodies).toEqual([
      {
        type: 'feature',
        title: 'Wishlist',
        spec: 'Customers can save products',
        priority: 'P1',
        start_mode: 'auto',
        queued: true,
        engine: 'auto',
        inputs: { with_checklist: true },
        start: false,
      },
    ])
    expect(await screen.findByText('CB-42 created')).toBeInTheDocument()
  })

  it('Create & Start Run posts start: true and opens the item', async () => {
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b))
    const { router } = renderApp(null, { route: NEW })
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Create & Start Run' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}/items/CB-42`))
    expect(bodies[0]).toMatchObject({ start: true, queued: false, start_mode: 'manual', type: 'feature' })
  })

  it('Just Create saves a pending item outside the queue', async () => {
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items', (b) => created(b))
    const { router } = renderApp(null, { route: NEW })
    await fillForm(user)
    expect(screen.queryByText('Start mode')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Just Create' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}`))
    expect(bodies[0]).toMatchObject({ start: false, queued: false, start_mode: 'manual' })
  })

  it('a refused start toasts start_error and opens the item', async () => {
    const user = userEvent.setup()
    capture('post', '/repos/:repo/work-items', (b) => created(b, { start_error: 'No free capacity' }))
    const { router } = renderApp(null, { route: NEW })
    await fillForm(user)
    await user.click(screen.getByRole('button', { name: 'Create & Start Run' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}/items/CB-42`))
    expect(await screen.findByText('No free capacity')).toBeInTheDocument()
  })

  it('a bug in a repo without a test command can be queued but not started', async () => {
    const user = userEvent.setup()
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/settings`, () =>
        HttpResponse.json({ ...fixtures.settingsRepo, test_command: null }),
      ),
    )
    renderApp(null, { route: NEW })
    await screen.findByRole('button', { name: 'Create & Start Run' })
    await user.click(screen.getByRole('radio', { name: 'Bug' }))
    const note = await screen.findByRole('note')
    expect(note).toHaveTextContent("this workflow can't start until a Superuser sets one")
    expect(within(note).getByRole('link', { name: 'Repo settings' })).toHaveAttribute('href', `/p/${REPO}/settings`)
    expect(screen.getByRole('button', { name: 'Create & Start Run' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Create & Queue' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Just Create' })).toBeEnabled()
  })

  it('without the Member role the actions are disabled', async () => {
    const me: Me = { ...fixtures.me, admin: false, repos: {} }
    server.use(http.get(`${DEMO_URL}/me`, () => HttpResponse.json(me)))
    renderApp(null, { route: NEW })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create & Queue' })).toBeDisabled())
    expect(screen.getByRole('button', { name: 'Create & Start Run' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Just Create' })).toBeDisabled()
  })
})

describe('Edit mode', () => {
  const pending = fixtures.items.pending

  it('prefills a pending item and PATCHes it', async () => {
    const user = userEvent.setup()
    const bodies = capture('patch', '/repos/:repo/work-items/:key', (b) => HttpResponse.json({ ...pending, ...b }))
    const { router } = renderApp(null, { route: `/p/${REPO}/items/${pending.key}/edit` })
    const title = await screen.findByRole('textbox', { name: /Title/ })
    expect(title).toHaveValue(pending.title)
    expect(screen.queryByRole('button', { name: 'Create & Queue' })).not.toBeInTheDocument()
    await user.clear(title)
    await user.type(title, 'Renamed')
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}/items/${pending.key}`))
    expect(bodies[0]).toMatchObject({ title: 'Renamed', type: pending.type, spec: pending.spec })
    expect(bodies[0]).not.toHaveProperty('start')
  })

  it('refuses to edit an item that is not pending', async () => {
    const started = fixtures.items.started
    renderApp(null, { route: `/p/${REPO}/items/${started.key}/edit` })
    expect(await screen.findByText('Only pending items can be edited')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: `Open ${started.key}` })).toHaveAttribute(
      'href',
      `/p/${REPO}/items/${started.key}`,
    )
  })
})

describe('Import tab', () => {
  const items = fixtures.backlog.items

  it('imports the selected issues', async () => {
    const user = userEvent.setup()
    const bodies = capture('post', '/repos/:repo/work-items/import', (b) =>
      HttpResponse.json(
        (b.source_keys as string[]).map((k, i) => ({ ...fixtures.items.pending, key: `CB-${100 + i}`, source_key: k })),
        { status: 201 },
      ),
    )
    const { router } = renderApp(null, { route: `${NEW}?tab=import` })
    await waitFor(() => expect(screen.getByTestId('board')).toHaveTextContent(`Jira · ${fixtures.backlog.board}`))
    expect(screen.getByText('Sample data')).toBeInTheDocument()
    expect(screen.getByText('Not connected')).toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Import Selected (0) to Queue' })
    expect(button).toBeDisabled()
    await user.click(await screen.findByRole('checkbox', { name: `Select ${items[0].source_key}` }))
    await user.click(screen.getByRole('checkbox', { name: `Select ${items[2].source_key}` }))
    expect(screen.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'mixed')
    await user.click(screen.getByRole('button', { name: 'Import Selected (2) to Queue' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/p/${REPO}`))
    expect(bodies).toEqual([
      { provider: 'jira', source_keys: [items[0].source_key, items[2].source_key], start_mode: 'manual' },
    ])
    expect(await screen.findByText('Imported 2 items')).toBeInTheDocument()
  })

  it('imports from a configured REST Web hook alongside built-in providers', async () => {
    const user = userEvent.setup()
    const hookItem = { ...items[0], source_key: 'PLN-1', title: 'Ship export' }
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/backlog/providers`, () =>
        HttpResponse.json([
          { id: 'jira', name: 'Jira Cloud', kind: 'provider', sample: false },
          { id: 'azure_devops', name: 'Azure DevOps', kind: 'provider', sample: false },
          { id: 'github', name: 'GitHub Issues', kind: 'provider', sample: false },
          { id: 'planning', name: 'Planning API', kind: 'webhook', sample: false },
        ]),
      ),
      http.get(`${DEMO_URL}/repos/:repo/backlog`, () =>
        HttpResponse.json({
          ...fixtures.backlog,
          provider: 'planning',
          connected: true,
          sample: false,
          board: 'Planning API',
          items: [hookItem],
        }),
      ),
    )
    const bodies = capture('post', '/repos/:repo/work-items/import', () =>
      HttpResponse.json([{ ...fixtures.items.pending, key: 'CB-101' }], { status: 201 }),
    )
    renderApp(null, { route: `${NEW}?tab=import` })

    await user.click(await screen.findByText('Web hooks · Planning API'))
    await user.click(await screen.findByRole('checkbox', { name: 'Select PLN-1' }))
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByTestId('board')).toHaveTextContent('Web hooks · Planning API')
    await user.click(screen.getByRole('button', { name: 'Import Selected (1) to Queue' }))

    await waitFor(() => {
      expect(bodies).toEqual([{ provider: 'planning', source_keys: ['PLN-1'], start_mode: 'manual' }])
    })
  })

  it('select all selects every visible issue, and search filters', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: `${NEW}?tab=import` })
    const all = await screen.findByRole('checkbox', { name: 'Select all' })
    await user.click(all)
    expect(screen.getByRole('button', { name: `Import Selected (${items.length}) to Queue` })).toBeEnabled()
    expect(all).toHaveAttribute('aria-checked', 'true')
    await user.click(all)
    expect(screen.getByRole('button', { name: 'Import Selected (0) to Queue' })).toBeDisabled()

    await user.type(screen.getByRole('searchbox', { name: 'Search issues' }), items[2].source_key)
    expect(screen.getAllByRole('checkbox', { name: /^Select [A-Z]/ })).toHaveLength(1)
    await user.click(screen.getByRole('checkbox', { name: 'Select all' }))
    expect(screen.getByRole('button', { name: 'Import Selected (1) to Queue' })).toBeEnabled()
  })
})

describe('Mobile', () => {
  it('offers no authoring on a phone', async () => {
    mockViewport(true)
    renderApp(null, { route: NEW })
    expect(await screen.findByText('Create work items from the desktop or a wider window')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Back to Queue/ })).toHaveAttribute('href', `/p/${REPO}`)
    expect(screen.queryByRole('textbox', { name: /Title/ })).not.toBeInTheDocument()
  })
})

describe('Breadcrumb', () => {
  it('uses shared spacing and preserves the create hierarchy', async () => {
    renderApp(null, { route: NEW })
    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' })
    const header = breadcrumb.closest('header')
    const page = header?.parentElement

    expect(breadcrumb.querySelector('ol')).toHaveClass('gap-2')
    expect(page).toHaveClass('py-6')
    expect(page).not.toHaveClass('pt-0')
    expect(header).toHaveClass('gap-4')
    expect(within(breadcrumb).getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/')
    expect(within(breadcrumb).getByRole('link', { name: REPO }).getAttribute('href')).toMatch(
      new RegExp(`^/p/${REPO}(?:\\?.*)?$`),
    )
    expect(within(breadcrumb).getByText('New work item').closest('[aria-current="page"]')).not.toBeNull()
  })

  it('keeps the item link and current-page marker in edit mode', async () => {
    const itemKey = fixtures.items.pending.key
    renderApp(null, { route: `/p/${REPO}/items/${itemKey}/edit` })
    const breadcrumb = await screen.findByRole('navigation', { name: 'Breadcrumb' })

    expect(within(breadcrumb).getByRole('link', { name: itemKey })).toHaveAttribute(
      'href',
      `/p/${REPO}/items/${itemKey}`,
    )
    expect(within(breadcrumb).getByText('Edit').closest('[aria-current="page"]')).not.toBeNull()
  })
})
