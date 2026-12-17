import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { afterEach, expect, it, vi } from 'vitest'
import type { GrillEvent } from '@/api/types'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const ROUTE = `/p/${REPO}/foundation`
const API = `${DEMO_URL}/repos/${REPO}/grill`

afterEach(() => vi.restoreAllMocks())

function mockMobileViewport() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width: 767px') || query.includes('max-width: 1199px'),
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

const sessionView = {
  session: {
    id: 'grill_1',
    status: 'active',
    version: 1,
    intention: 'Build a billing engine',
    preset: 'lean',
    preset_label: 'Lean',
    document_paths: ['goal/problem.md'],
    coverage_mode: 'optional',
    engine: 'copilot',
    model: 'test-model',
    branch: 'intention-foundation/grill-1',
    created_at: '2026-12-08T10:00:00Z',
    archived_at: null,
  },
  turns: [],
  events: [],
  attachments: [],
  spend_usd: 0.05,
}

function mockDocumentRoutes() {
  const presets = [
    { id: 'lean', label: 'Lean', included_documents: ['goal/problem.md'], omitted_documents: ['goal/glossary.md', 'architecture/decisions/long-running-project-context.md', 'solution/solution.md'] },
    { id: 'minimum', label: 'Minimum', included_documents: ['goal/problem.md'], omitted_documents: ['goal/glossary.md', 'architecture/decisions/long-running-project-context.md', 'solution/solution.md'] },
    { id: 'shipped-defaults', label: 'Shipped defaults', included_documents: ['goal/problem.md'], omitted_documents: ['goal/glossary.md', 'architecture/decisions/long-running-project-context.md', 'solution/solution.md'] },
    { id: 'all', label: 'All', included_documents: ['goal/problem.md', 'goal/glossary.md', 'architecture/decisions/long-running-project-context.md', 'solution/solution.md'], omitted_documents: [] },
  ]
  const documents = {
    source: 'default_branch',
    version: 'v1',
    documents: [
      { path: '.intention/goal/problem.md', size: 20, modified: null },
      { path: '.intention/solution/solution.md', size: 30, modified: null },
    ],
  }
  const content = (path: string | null) => ({
    path: path ?? '.intention/goal/problem.md',
    text: path?.endsWith('solution.md')
      ? '# Solution\n\nA simple solution.'
      : '---\nstatus: draft\nreason: ""\ndepends_on:\n  - goal/requirements.md\n---\n\n# Project problem\n\nInvoices are difficult.',
    binary: false,
    truncated: false,
  })
  server.use(
    http.get(`${API}/presets`, () => HttpResponse.json(presets)),
    http.get(`${API}/documents`, () => HttpResponse.json(documents)),
    http.get(`${API}/sessions/:id/documents`, () => HttpResponse.json({ ...documents, source: 'worktree' })),
    http.get(`${API}/documents/content`, ({ request }) =>
      HttpResponse.json(content(new URL(request.url).searchParams.get('path'))),
    ),
    http.get(`${API}/sessions/:id/documents/content`, ({ request }) =>
      HttpResponse.json(content(new URL(request.url).searchParams.get('path'))),
    ),
    http.get(`${API}/sessions/:id/events`, () =>
      HttpResponse.text(': keepalive\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
    ),
  )
}

it('lists Foundation documents and opens their live content in a sheet', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  let created: unknown
  let sent: unknown
  server.use(
    http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })),
    http.post(`${API}/sessions`, async ({ request }) => {
      created = await request.json()
      return HttpResponse.json(sessionView, { status: 201 })
    }),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent = await request.json()
      return HttpResponse.json({ id: 'turn_1' }, { status: 202 })
    }),
  )
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('heading', { name: 'Intention & Foundation' })).toBeVisible()
  await user.click(await screen.findByText('Intention & Foundation documents', { selector: 'summary' }))
  expect(await screen.findByRole('button', { name: 'Preview .intention/goal/problem.md' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Preview .intention/solution/solution.md' })).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'Preview .intention/goal/problem.md' }))
  const documentSheet = await screen.findByRole('dialog')
  expect(await within(documentSheet).findByRole('heading', { name: 'Project problem' })).toBeVisible()
  expect(within(documentSheet).getByRole('tabpanel')).not.toHaveTextContent('status: draft')
  expect(within(documentSheet).getByRole('tabpanel')).toHaveTextContent('Invoices are difficult.')
  await user.click(within(documentSheet).getByRole('tab', { name: 'Raw content' }))
  expect(within(documentSheet).getByRole('tabpanel')).toHaveTextContent('status: draft')
  await user.click(within(documentSheet).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  await user.click(screen.getByRole('button', { name: 'Preview .intention/solution/solution.md' }))
  const solutionSheet = await screen.findByRole('dialog')
  expect(await within(solutionSheet).findByRole('heading', { name: 'Solution' })).toBeVisible()
  await user.click(within(solutionSheet).getByRole('button', { name: 'Close' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  const guidanceSummary = screen.getByText(/Document guidance · Shipped defaults/, { selector: 'summary' })
  expect(guidanceSummary).toHaveTextContent('Optional')
  expect(guidanceSummary.closest('details')).not.toHaveAttribute('open')
  await user.click(guidanceSummary)
  expect(guidanceSummary.closest('details')).toHaveAttribute('open')
  expect(screen.queryByText(/Included documents guide priorities/)).not.toBeInTheDocument()
  const optionalRadio = screen.getByRole('radio', { name: 'Optional' })
  expect(optionalRadio).toHaveAttribute('aria-checked', 'true')
  expect(optionalRadio.closest('details')).toBe(guidanceSummary.closest('details'))
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Lean' }))
  const controls = screen.getByRole('group', { name: 'Document guidance controls' })
  expect(within(controls).getByRole('combobox', { name: 'Document guidance' })).toBeVisible()
  const reviewButton = within(controls).getByRole('button', { name: 'Review documents' })
  expect(reviewButton).toBeVisible()
  expect(within(controls).queryByRole('button', { name: /Included \(/ })).not.toBeInTheDocument()
  expect(within(controls).queryByRole('button', { name: /Not included \(/ })).not.toBeInTheDocument()

  const documentsPanel = screen.getByRole('region', { name: 'Intention & Foundation documents' })
  await user.click(reviewButton)
  const guidanceSheet = await screen.findByRole('dialog')
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (1)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Not included (3)' })).toBeVisible()
  const problemDocument = within(guidanceSheet).getByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  })
  expect(problemDocument).toBeVisible()
  const problemDescription = within(guidanceSheet).getByText(
    'Defines the problem, why it matters, scope, and success criteria.',
  )
  expect(problemDescription).toHaveClass('text-xs')
  expect(problemDocument).toContainElement(problemDescription)
  const problemRow = problemDocument.closest('li')
  expect(problemRow).toHaveClass('items-start')
  expect(problemDocument.closest('li')?.textContent).toContain('Covered')
  expect(problemDocument).toContainElement(within(problemRow!).getByText('Covered'))
  const existingSolution = within(guidanceSheet).getByRole('button', {
    name: 'Preview .intention/solution/solution.md',
  })
  expect(existingSolution.closest('li')?.textContent).toContain('Covered')
  const missingGlossary = within(guidanceSheet).getByRole('button', {
    name: 'Preview .intention/goal/glossary.md',
  })
  expect(missingGlossary).toBeVisible()
  expect(within(guidanceSheet).getByText('Defines shared project terminology.')).toBeVisible()
  expect(missingGlossary.closest('li')?.textContent).not.toContain('Covered')
  expect(within(guidanceSheet).queryByRole('checkbox')).not.toBeInTheDocument()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Close' }))
  expect(within(documentsPanel).getByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  })).toBeVisible()

  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'All' }))
  await user.click(within(controls).getByRole('button', { name: 'Review documents' }))
  const allGuidanceSheet = await screen.findByRole('dialog')
  expect(within(allGuidanceSheet).getByRole('heading', { name: 'Included (4)' })).toBeVisible()
  expect(within(allGuidanceSheet).getByRole('heading', { name: 'Not included (0)' })).toBeVisible()
  expect(within(allGuidanceSheet).getByText('All catalog documents are included.')).toBeVisible()
  const unknownDocument = within(allGuidanceSheet).getByRole('button', {
    name: 'Preview .intention/architecture/decisions/long-running-project-context.md',
  })
  expect(unknownDocument).toBeVisible()
  await user.click(unknownDocument)
  expect(await within(allGuidanceSheet).findByRole('button', { name: 'Back to Guidance' })).toBeVisible()
  await user.click(within(allGuidanceSheet).getByRole('button', { name: 'Back to Guidance' }))
  await user.click(within(allGuidanceSheet).getByRole('button', { name: 'Close' }))
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Lean' }))
  await user.type(screen.getByRole('textbox', { name: 'Project intention' }), 'Build a billing engine')
  await user.click(screen.getByRole('button', { name: 'Start Grill' }))

  await waitFor(() =>
    expect(created).toEqual({
      intention: 'Build a billing engine',
      preset: 'lean',
      coverage_mode: 'optional',
    }),
  )
  await waitFor(() => expect(sent).toMatchObject({ text: 'Build a billing engine', attachments: [] }))
  const conversation = screen.getByRole('region', { name: 'Intention & Foundation conversation' })
  const conversationLog = within(conversation).getByRole('log', { name: 'Grill conversation' })
  expect(within(conversation).getByRole('button', { name: 'New Grill session' })).toBeVisible()
  expect(within(conversationLog).queryByRole('button', { name: 'New Grill session' })).not.toBeInTheDocument()
  expect(within(conversation).queryByText(/Intention & Foundation spend/)).not.toBeInTheDocument()
  expect(conversationLog).not.toHaveTextContent('Intention & Foundation spend')
})

it('reconciles a server message event that omits its role', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  let currentView: Omit<typeof sessionView, 'events'> & { events: GrillEvent[] } = sessionView
  server.use(
    http.get(API, () => HttpResponse.json(currentView)),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      const body = await request.json() as { text: string }
      currentView = {
        ...sessionView,
        events: [{
          id: 'initial-user-message',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: 'test-user',
          payload: {
            turn_id: 'turn_initial',
            text: body.text,
            attachments: [],
          },
        }],
      }
      return HttpResponse.json({ id: 'turn_initial' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  const intention = 'Any missing document'
  await user.type(await screen.findByRole('textbox', { name: 'Message the Grill' }), intention)
  await user.click(screen.getByRole('button', { name: 'Send' }))

  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await waitFor(() =>
    expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(1),
  )
  expect(within(log).queryByText('Sending…')).not.toBeInTheDocument()
})

it('shows a jump-to-latest button only when the conversation is scrolled up', async () => {
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json(sessionView)))
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const conversationLog = await screen.findByRole('log', { name: 'Grill conversation' })
  Object.defineProperties(conversationLog, {
    scrollHeight: { configurable: true, value: 1000 },
    clientHeight: { configurable: true, value: 400 },
  })

  expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

  conversationLog.scrollTop = 575
  fireEvent.scroll(conversationLog)
  await screen.findByRole('button', { name: 'Jump to latest' })

  conversationLog.scrollTop = 576
  fireEvent.scroll(conversationLog)
  expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()

  conversationLog.scrollTop = 575
  fireEvent.scroll(conversationLog)
  const visibleJumpButton = await screen.findByRole('button', { name: 'Jump to latest' })
  expect(visibleJumpButton).toHaveClass(
    'bg-ink',
    'text-inverse',
    'bottom-3',
    'left-1/2',
    '-translate-x-1/2',
  )
  visibleJumpButton.focus()
  await user.keyboard('{Enter}')

  expect(conversationLog.scrollTop).toBe(conversationLog.scrollHeight)
  expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
})

it('uses the existing primary color for Foundation actions and selected coverage only', async () => {
  const user = userEvent.setup()
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })))
  renderApp(null, { route: ROUTE })

  const startButton = await screen.findByRole('button', { name: 'Start Grill' })
  expect(startButton).toHaveClass(
    'bg-ink',
    'hover:bg-ink/85',
    'text-inverse',
    'disabled:bg-paper-2',
  )
  expect(startButton).toBeDisabled()

  const optional = screen.getByRole('radio', { name: 'Optional' })
  const mandatory = screen.getByRole('radio', { name: 'Mandatory' })
  expect(optional).toHaveAttribute('aria-checked', 'true')
  expect(optional).toHaveAttribute('data-state', 'checked')
  expect(mandatory).toHaveAttribute('aria-checked', 'false')
  expect(mandatory).toHaveAttribute('data-state', 'unchecked')
  expect(optional).toHaveClass(
    'data-[state=checked]:border-ink',
    'data-[state=checked]:bg-ink',
    'data-[state=checked]:text-inverse',
  )

  const controls = screen.getByRole('group', { name: 'Document guidance controls' })
  const review = within(controls).getByRole('button', { name: 'Review documents' })
  expect(review).toHaveClass('bg-paper')
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))
  const guidanceSheet = await screen.findByRole('dialog')
  const applySelection = within(guidanceSheet).getByRole('button', { name: 'Apply selection' })
  expect(applySelection).toHaveClass('bg-paper')
})

it('scrolls to the latest message when an existing conversation initially overflows', async () => {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label') === 'Grill conversation' ? 1000 : 0
  })
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label') === 'Grill conversation' ? 400 : 0
  })
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json({
    ...sessionView,
    events: [{
      id: 'event_old',
      seq: 1,
      kind: 'message',
      at: '2026-12-08T10:00:00Z',
      by: null,
      payload: { role: 'assistant', text: 'Earlier project discussion.' },
    }],
  })))
  renderApp(null, { route: ROUTE })

  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await waitFor(() => expect(log.scrollTop).toBe(log.scrollHeight))
  expect(screen.queryByRole('button', { name: 'Jump to latest' })).not.toBeInTheDocument()
})

it('warns about new agent messages received while scrolled up', async () => {
  mockDocumentRoutes()
  let pushEvent: ((event: object) => void) | undefined
  let resolveStreamReady!: () => void
  const streamReady = new Promise<void>((resolve) => {
    resolveStreamReady = resolve
  })
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'event_old_agent',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: { role: 'assistant', text: 'An earlier agent reply.' },
      }],
    })),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(new ReadableStream<Uint8Array>({
        start(controller) {
          pushEvent = (event) => {
            controller.enqueue(new TextEncoder().encode(
              `event: grill_event\ndata: ${JSON.stringify(event)}\n\n`,
            ))
          }
          resolveStreamReady()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    ),
  )
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await streamReady
  let scrollHeight = 1000
  Object.defineProperties(log, {
    scrollHeight: { configurable: true, get: () => scrollHeight },
    clientHeight: { configurable: true, value: 400 },
  })

  log.scrollTop = 600
  fireEvent.scroll(log)
  scrollHeight = 1100
  const send = (event: object) => {
    if (!pushEvent) throw new Error('Grill event stream is not ready')
    pushEvent(event)
  }
  send({
    id: 'event_user_at_latest',
    seq: 2,
    kind: 'message',
    at: '2026-12-08T10:00:02Z',
    by: null,
    payload: { role: 'user', text: 'A new message at the latest position.' },
  })
  expect(await within(log).findByText('A new message at the latest position.')).toBeVisible()
  await waitFor(() => expect(log.scrollTop).toBe(1100))

  log.scrollTop = 500
  fireEvent.scroll(log)
  expect(screen.getByRole('button', { name: /Jump to latest/ })).toBeVisible()
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()

  scrollHeight = 1200
  send({
    id: 'event_user_new',
    seq: 3,
    kind: 'message',
    at: '2026-12-08T10:00:02Z',
    by: null,
    payload: { role: 'user', text: 'A new user message.' },
  })
  expect(await within(log).findByText('A new user message.')).toBeVisible()
  expect(log.scrollTop).toBe(500)
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()

  scrollHeight = 1300
  send({
    id: 'event_activity_new',
    seq: 4,
    kind: 'activity',
    at: '2026-12-08T10:00:03Z',
    by: null,
    payload: { label: 'Read file', category: 'read', count: 1, state: 'running' },
  })
  expect(await within(log).findByText(/Working: Read file/)).toBeVisible()
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()

  const newAgentMessage = {
    id: 'event_agent_new',
    seq: 5,
    kind: 'message',
    at: '2026-12-08T10:00:04Z',
    by: null,
    payload: { role: 'assistant', text: 'A new agent reply.' },
  }
  send(newAgentMessage)
  expect(await within(log).findByText('A new agent reply.')).toBeVisible()
  const messageStatus = screen.getByText('New messages', { selector: '[role="status"]' })
  expect(messageStatus).toHaveAttribute('role', 'status')
  expect(messageStatus).toHaveClass('sr-only')
  const jumpButton = screen.getByRole('button', { name: /^Jump to latest$/ })
  expect(jumpButton).toBeVisible()
  const unreadTag = within(jumpButton).getByText('New messages')
  expect(unreadTag).toHaveClass('bg-attention-ink', 'text-inverse')

  await user.click(jumpButton)
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()
  expect(log.scrollTop).toBe(1300)

  scrollHeight = 1400
  send({
    ...newAgentMessage,
    id: 'event_agent_at_latest',
    seq: 6,
    payload: { role: 'assistant', text: 'A reply at the latest position.' },
  })
  expect(await within(log).findByText('A reply at the latest position.')).toBeVisible()
  await waitFor(() => expect(log.scrollTop).toBe(1400))
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()

  log.scrollTop = 500
  fireEvent.scroll(log)
  scrollHeight = 1500
  send({
    ...newAgentMessage,
    id: 'event_agent_while_away',
    seq: 7,
    payload: { role: 'assistant', text: 'A reply while reading older messages.' },
  })
  expect(await screen.findByText('New messages', { selector: '[role="status"]' })).toBeInTheDocument()

  log.scrollTop = 1100
  fireEvent.scroll(log)
  expect(screen.queryByText('New messages')).not.toBeInTheDocument()

  log.scrollTop = 500
  fireEvent.scroll(log)
  scrollHeight = 1600
  send({
    ...newAgentMessage,
    id: 'event_agent_before_new_session',
    seq: 8,
    payload: { role: 'assistant', text: 'A final reply before a new session.' },
  })
  expect(await screen.findByText('New messages', { selector: '[role="status"]' })).toBeInTheDocument()

  await user.click(screen.getByRole('button', { name: 'New Grill session' }))
  await waitFor(() => expect(screen.queryByText('New messages')).not.toBeInTheDocument())
})

it('opens the guidance sheet without expanding the mobile workspace disclosure', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })))
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const disclosure = await screen.findByText('Intention & Foundation documents', { selector: 'summary' })
  expect(disclosure.closest('details')).not.toHaveAttribute('open')
  await user.click(screen.getByRole('button', { name: 'Review documents' }))

  expect(disclosure.closest('details')).not.toHaveAttribute('open')
  const guidanceSheet = await screen.findByRole('dialog')
  expect(within(guidanceSheet).getByRole('heading', { name: 'Document guidance' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (1)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Not included (3)' })).toBeVisible()
})

it('opens guidance in the sheet and previews documents without hiding workspace', async () => {
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })))
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('heading', { name: 'Intention & Foundation' })).toBeVisible()
  await screen.findByRole('button', { name: 'Preview .intention/goal/problem.md' })
  const documentsPanel = screen.getByRole('region', { name: 'Intention & Foundation documents' })
  expect(await within(documentsPanel).findByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Review documents' }))

  const guidanceSheet = await screen.findByRole('dialog')
  expect(within(guidanceSheet).getByRole('heading', { name: 'Document guidance' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (1)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Not included (3)' })).toBeVisible()
  expect(documentsPanel).toBeInTheDocument()

  await user.click(within(guidanceSheet).getByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  }))
  expect(await within(guidanceSheet).findByRole('heading', { name: 'Project problem' })).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Back to Guidance' }))
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (1)' })).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Close' }))
  expect(within(documentsPanel).getByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Review documents' }))
  const reopenedGuidanceSheet = await screen.findByRole('dialog')
  expect(within(reopenedGuidanceSheet).getByRole('heading', { name: 'Document guidance' })).toBeVisible()
  await user.click(within(reopenedGuidanceSheet).getByRole('button', { name: 'Close' }))

  await user.click(await screen.findByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))
  const customSheet = screen.getByRole('dialog')
  await user.click(within(customSheet).getByRole('checkbox', {
    name: 'Include .intention/solution/solution.md',
  }))
  await user.click(within(customSheet).getByRole('button', { name: 'Apply selection' }))
  expect(within(customSheet).getByRole('checkbox', {
    name: 'Remove .intention/solution/solution.md',
  })).toBeChecked()
  await user.click(within(customSheet).getByRole('button', { name: 'Close' }))
  expect(within(documentsPanel).getByRole('button', {
    name: 'Preview .intention/goal/problem.md',
  })).toBeVisible()
})

it('starts mandatory coverage and shows the saved mode as read-only', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  let created: unknown
  server.use(
    http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })),
    http.post(`${API}/sessions`, async ({ request }) => {
      created = await request.json()
      return HttpResponse.json({
        ...sessionView,
        session: { ...sessionView.session, coverage_mode: 'mandatory' },
      }, { status: 201 })
    }),
    http.post(`${API}/sessions/:id/messages`, () =>
      HttpResponse.json({ id: 'turn_1' }, { status: 202 }),
    ),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.click(await screen.findByText(
    /Document guidance · Shipped defaults · Optional/,
    { selector: 'summary' },
  ))
  await user.click(await screen.findByRole('radio', { name: 'Mandatory' }))
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))
  const guidanceSheet = screen.getByRole('dialog')
  expect(within(guidanceSheet).getByRole('heading', { name: 'Document guidance' })).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Apply selection' }))
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Close' }))
  expect(screen.getByRole('radio', { name: 'Mandatory' })).toHaveAttribute('aria-checked', 'true')
  await user.type(screen.getByRole('textbox', { name: 'Project intention' }), 'Build an issue tracker')
  await user.click(screen.getByRole('button', { name: 'Start Grill' }))

  await waitFor(() =>
    expect(created).toEqual({
      intention: 'Build an issue tracker',
      preset: 'shipped-defaults',
      coverage_mode: 'mandatory',
      custom_document_paths: ['goal/problem.md'],
    }),
  )
  const mandatorySummary = screen.getByText(
    /Document guidance · Custom · Mandatory/,
    { selector: 'summary' },
  )
  const activeGuidance = mandatorySummary.closest('details')
  if (activeGuidance && !activeGuidance.hasAttribute('open')) await user.click(mandatorySummary)
  expect(await screen.findByText('Question coverage is Mandatory (fixed for this session).')).toBeVisible()
  expect(screen.queryByRole('radio', { name: 'Mandatory' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'New Grill session' }))
  expect(screen.getByRole('radio', { name: 'Optional' })).toHaveAttribute('aria-checked', 'true')
})

it('stages custom document selection, previews paths, and sends it when starting a session', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  server.use(
    http.get(`${API}/documents/content`, ({ request }) => {
      const path = new URL(request.url).searchParams.get('path')
      return path === '.intention/goal/glossary.md'
        ? HttpResponse.json({ detail: 'Preview unavailable' }, { status: 404 })
        : HttpResponse.json({
            path,
            text: path === '.intention/solution/solution.md' ? '# Solution\n\nA simple solution.' : '# Document',
            binary: false,
            truncated: false,
          })
    }),
  )
  let created: unknown
  server.use(
    http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })),
    http.post(`${API}/sessions`, async ({ request }) => {
      created = await request.json()
      return HttpResponse.json({
        ...sessionView,
        session: {
          ...sessionView.session,
          custom_document_paths: ['solution/solution.md'],
          document_paths: ['solution/solution.md'],
        },
      }, { status: 201 })
    }),
    http.post(`${API}/sessions/:id/messages`, () =>
      HttpResponse.json({ id: 'turn_1' }, { status: 202 }),
    ),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  expect(await screen.findByRole('heading', { name: 'Intention & Foundation' })).toBeVisible()
  await user.click(await screen.findByText('Intention & Foundation documents', { selector: 'summary' }))
  expect(await screen.findByRole('button', { name: 'Preview .intention/solution/solution.md' })).toBeVisible()
  await user.click(screen.getByText(/Document guidance · Shipped defaults/, { selector: 'summary' }))
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))

  const guidanceSheet = screen.getByRole('dialog')
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (1)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Not included (3)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('checkbox', { name: 'Remove .intention/goal/problem.md' })).toBeChecked()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Preview .intention/goal/glossary.md' }))
  expect(await within(guidanceSheet).findByRole('alert')).toHaveTextContent('Preview unavailable')
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Back to Guidance' }))

  await user.click(within(guidanceSheet).getByRole('checkbox', { name: 'Remove .intention/goal/problem.md' }))
  expect(within(guidanceSheet).getByText('No documents are included in this selection.')).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('checkbox', { name: 'Include .intention/solution/solution.md' }))
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Preview .intention/solution/solution.md' }))
  expect(await within(guidanceSheet).findByRole('heading', { name: 'Solution' })).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Back to Guidance' }))
  expect(within(guidanceSheet).getByRole('button', { name: 'Preview .intention/solution/solution.md' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('button', { name: 'Apply selection' })).toBeVisible()
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Apply selection' }))

  expect(within(guidanceSheet).getByRole('checkbox', {
    name: 'Remove .intention/solution/solution.md',
  })).toBeChecked()
  expect(within(guidanceSheet).getByRole('checkbox', {
    name: 'Include .intention/goal/problem.md',
  })).not.toBeChecked()

  await user.click(within(guidanceSheet).getByRole('button', { name: 'Close' }))
  const controls = screen.getByRole('group', { name: 'Document guidance controls' })
  expect(within(controls).getByRole('button', { name: 'Review documents' })).toBeVisible()
  await user.type(screen.getByRole('textbox', { name: 'Project intention' }), 'Build a billing engine')
  await user.click(screen.getByRole('button', { name: 'Start Grill' }))
  await waitFor(() =>
    expect(created).toEqual({
      intention: 'Build a billing engine',
      preset: 'shipped-defaults',
      coverage_mode: 'optional',
      custom_document_paths: ['solution/solution.md'],
    }),
  )
})

it('persists custom paths for an active session and clears them when a named preset is selected', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  const patches: Record<string, unknown>[] = []
  let currentSession: typeof sessionView.session & {
    custom_document_paths: string[] | null
  } = { ...sessionView.session, custom_document_paths: null }
  server.use(
    http.get(API, () => HttpResponse.json({ ...sessionView, session: currentSession })),
    http.patch(`${API}/sessions/:id`, async ({ request }) => {
      const body = await request.json() as Record<string, unknown>
      patches.push(body)
      currentSession = {
        ...currentSession,
        preset: typeof body.preset === 'string' ? body.preset : currentSession.preset,
        custom_document_paths: Array.isArray(body.custom_document_paths)
          ? body.custom_document_paths as string[]
          : null,
      }
      return HttpResponse.json({ ...sessionView, session: currentSession })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.click(await screen.findByText(/Document guidance · Lean/, { selector: 'summary' }))
  await user.click(await screen.findByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))
  const guidanceSheet = screen.getByRole('dialog')
  await user.click(within(guidanceSheet).getByRole('checkbox', { name: 'Include .intention/solution/solution.md' }))
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Apply selection' }))
  await waitFor(() =>
    expect(patches[0]).toEqual({
      preset: 'lean',
      custom_document_paths: ['goal/problem.md', 'solution/solution.md'],
    }),
  )
  expect(within(guidanceSheet).getByRole('heading', { name: 'Included (2)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('heading', { name: 'Not included (2)' })).toBeVisible()
  expect(within(guidanceSheet).getByRole('checkbox', {
    name: 'Remove .intention/solution/solution.md',
  })).toBeChecked()

  await user.click(within(guidanceSheet).getByRole('button', { name: 'Close' }))
  const controls = screen.getByRole('group', { name: 'Document guidance controls' })
  expect(within(controls).getByRole('button', { name: 'Review documents' })).toBeVisible()
  await user.click(screen.getByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Minimum' }))
  await waitFor(() => expect(patches[1]).toEqual({ preset: 'minimum' }))
  expect(screen.getByRole('combobox', { name: 'Document guidance' })).toHaveTextContent('Minimum')
})

it('keeps custom guidance open and reports a failed active-session save', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json(sessionView)),
    http.patch(`${API}/sessions/:id`, () =>
      HttpResponse.json({ detail: 'Apply failed' }, { status: 500 }),
    ),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.click(await screen.findByText(/Document guidance · Lean/, { selector: 'summary' }))
  await user.click(await screen.findByRole('combobox', { name: 'Document guidance' }))
  await user.click(await screen.findByRole('option', { name: 'Custom' }))

  const guidanceSheet = screen.getByRole('dialog')
  const newPath = within(guidanceSheet).getByRole('checkbox', {
    name: 'Include .intention/solution/solution.md',
  })
  await user.click(newPath)
  await user.click(within(guidanceSheet).getByRole('button', { name: 'Apply selection' }))

  expect(await within(guidanceSheet).findByRole('alert')).toHaveTextContent('Apply failed')
  expect(within(guidanceSheet).getByRole('checkbox', {
    name: 'Remove .intention/solution/solution.md',
  })).toBeChecked()
})

it('groups tool activity by turn, expands current details, and collapses earlier turns', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [
        {
          id: 'turn_old',
          seq: 1,
          status: 'completed',
          payload: { text: 'Earlier work' },
          result: null,
          created_at: '2026-12-08T09:00:00Z',
          updated_at: '2026-12-08T09:00:20Z',
        },
        {
          id: 'turn_current',
          seq: 2,
          status: 'running',
          payload: { text: 'Current work' },
          result: null,
          created_at: '2026-12-08T10:00:00Z',
          updated_at: '2026-12-08T10:00:00Z',
        },
      ],
      events: [
        {
          id: 'event_user',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: { role: 'user', text: 'Keep my messages on the right.' },
        },
        {
          id: 'event_agent',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { role: 'assistant', text: 'I will ask about open decisions.' },
        },
        ...[
          {
            turn_id: 'turn_old',
            label: 'Read file',
            category: 'read',
            count: 1,
            state: 'running',
            path: 'docs/old.md',
          },
          { turn_id: 'turn_old', state: 'done', activity_seq: 3, duration_ms: 500 },
          {
            turn_id: 'turn_current',
            label: 'Search files',
            category: 'search',
            count: 2,
            state: 'running',
          },
          { turn_id: 'turn_current', state: 'done', activity_seq: 5, duration_ms: 1200 },
          {
            turn_id: 'turn_current',
            label: 'Run command',
            category: 'command',
            count: 1,
            state: 'running',
            command: 'cat .env',
            output: 'sensitive output',
            reasoning: 'private thought',
          },
          { turn_id: 'turn_current', state: 'failed', activity_seq: 7 },
          {
            turn_id: 'turn_current',
            label: 'Read file',
            category: 'read',
            count: 1,
            state: 'running',
            path: 'docs/current.md',
          },
        ].map((payload, index) => ({
          id: `event_activity_${index}`,
          seq: index + 3,
          kind: 'activity',
          at: `2026-12-08T10:00:0${index + 2}Z`,
          by: null,
          payload,
        })),
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(log).toHaveAttribute('tabindex', '0')
  const userMessage = within(log).getByRole('article', { name: 'Your message' })
  const agentMessage = within(log).getByRole('article', { name: 'Agent message' })

  expect(userMessage.parentElement).toHaveClass('justify-end')
  expect(agentMessage.parentElement).toHaveClass('justify-start')
  expect(userMessage).toHaveClass('max-w-[80%]', 'min-w-0')
  expect(agentMessage).toHaveClass('max-w-[80%]', 'min-w-0')
  expect(userMessage).toHaveTextContent('Keep my messages on the right.')
  expect(agentMessage).toHaveTextContent('I will ask about open decisions.')
  const groups = Array.from(log.querySelectorAll('details'))
  expect(groups).toHaveLength(2)
  expect(groups[0]).not.toHaveAttribute('open')
  expect(groups[1]).toHaveAttribute('open')
  expect(groups[0]?.querySelector('summary')).toHaveTextContent('Read 1 file · 500ms')
  expect(groups[1]?.querySelector('summary')).toHaveTextContent(
    'Read 1 file · Searched for 2 phrases · Ran 1 command · 1 failed · 1.2s',
  )
  expect(within(log).getByText('Completed: Search files · 1.2s')).toBeVisible()
  expect(within(log).getByText('Failed: Run command')).toBeVisible()
  expect(within(log).getByText('Working: Read file · docs/current.md')).toBeVisible()
  expect(groups[0]?.querySelector('p')).not.toBeVisible()
  expect(log).not.toHaveTextContent(/call_|cat \.env|sensitive output|private thought/)
})

it('keeps legacy activity events visible when metadata is missing', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_legacy',
        seq: 1,
        status: 'completed',
        payload: { text: 'Older turn' },
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:10Z',
      }],
      events: [
        {
          id: 'legacy_start',
          seq: 1,
          kind: 'activity',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { turn_id: 'turn_legacy', label: 'view', state: 'running' },
        },
        {
          id: 'legacy_done',
          seq: 2,
          kind: 'activity',
          at: '2026-12-08T10:00:02Z',
          by: null,
          payload: {
            turn_id: 'turn_legacy',
            label: 'call_sensitive_id',
            state: 'done',
            activity_seq: 1,
          },
        },
        {
          id: 'legacy_glob',
          seq: 3,
          kind: 'activity',
          at: '2026-12-08T10:00:03Z',
          by: null,
          payload: { turn_id: 'turn_legacy', label: 'glob', state: 'running' },
        },
        {
          id: 'legacy_glob_done',
          seq: 4,
          kind: 'activity',
          at: '2026-12-08T10:00:04Z',
          by: null,
          payload: {
            turn_id: 'turn_legacy',
            label: 'call_another_sensitive_id',
            state: 'done',
            activity_seq: 3,
            duration_ms: 500,
          },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(log.querySelector('details')).toHaveAttribute('open')
  expect(within(log).getByText('Read 1 file · 1 other step · 500ms')).toBeVisible()
  expect(within(log).getByText('Completed: Read file')).toBeVisible()
  expect(within(log).getByText('Completed: Find files · 500ms')).toBeVisible()
  expect(log).not.toHaveTextContent('call_sensitive_id')
  expect(log).not.toHaveTextContent('call_another_sensitive_id')
})

it('shows the latest completed activity expanded when no turn is active', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [
        {
          id: 'turn_old',
          seq: 1,
          status: 'completed',
          payload: {},
          result: null,
          created_at: '2026-12-08T09:00:00Z',
          updated_at: '2026-12-08T09:00:10Z',
        },
        {
          id: 'turn_latest',
          seq: 2,
          status: 'completed',
          payload: {},
          result: null,
          created_at: '2026-12-08T10:00:00Z',
          updated_at: '2026-12-08T10:00:10Z',
        },
      ],
      events: [
        {
          id: 'old_read',
          seq: 1,
          kind: 'activity',
          at: '2026-12-08T09:00:01Z',
          by: null,
          payload: { turn_id: 'turn_old', label: 'Read file', category: 'read', count: 1, state: 'done' },
        },
        {
          id: 'latest_search',
          seq: 2,
          kind: 'activity',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { turn_id: 'turn_latest', label: 'Search files', category: 'search', count: 1, state: 'done' },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const groups = Array.from(log.querySelectorAll('details'))
  expect(groups).toHaveLength(2)
  expect(groups[0]).not.toHaveAttribute('open')
  expect(groups[1]).toHaveAttribute('open')
})

it('collapses the previous activity group when a new group arrives', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_old',
        seq: 1,
        status: 'completed',
        payload: {},
        result: null,
        created_at: '2026-12-08T09:00:00Z',
        updated_at: '2026-12-08T09:00:10Z',
      }],
      events: [{
        id: 'old_read',
        seq: 1,
        kind: 'activity',
        at: '2026-12-08T09:00:01Z',
        by: null,
        payload: { turn_id: 'turn_old', label: 'Read file', category: 'read', count: 1, state: 'done' },
      }],
    })),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(
        `event: grill_event\ndata: ${JSON.stringify({
          id: 'new_search',
          seq: 2,
          kind: 'activity',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { turn_id: 'turn_new', label: 'Search files', category: 'search', count: 1, state: 'running' },
        })}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    ),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await waitFor(() => {
    const groups = Array.from(log.querySelectorAll('details'))
    expect(groups).toHaveLength(2)
    expect(groups[0]).not.toHaveAttribute('open')
    expect(groups[1]).toHaveAttribute('open')
  })
})

it('collapses the open activity group when the agent replies', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_current',
        seq: 1,
        status: 'running',
        payload: {},
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:00Z',
      }],
      events: [{
        id: 'current_read',
        seq: 1,
        kind: 'activity',
        at: '2026-12-08T10:00:01Z',
        by: null,
        payload: { turn_id: 'turn_current', label: 'Read file', category: 'read', count: 1, state: 'done' },
      }],
    })),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(
        `event: grill_event\ndata: ${JSON.stringify({
          id: 'agent_reply',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:02Z',
          by: null,
          payload: { turn_id: 'turn_current', role: 'assistant', text: 'The task is complete.' },
        })}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      ),
    ),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await waitFor(() => {
    expect(within(log).getByText('The task is complete.')).toBeVisible()
    expect(log.querySelector('details')).not.toHaveAttribute('open')
  })
})

it('coalesces_progress_and_tracks_reply_order', async () => {
  mockDocumentRoutes()
  let pushEvent: ((event: object) => void) | undefined
  let resolveStreamReady!: () => void
  const streamReady = new Promise<void>((resolve) => {
    resolveStreamReady = resolve
  })
  server.use(
    http.get(API, () => HttpResponse.json(sessionView)),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(new ReadableStream<Uint8Array>({
        start(controller) {
          pushEvent = (event) => {
            controller.enqueue(new TextEncoder().encode(
              `event: grill_event\ndata: ${JSON.stringify(event)}\n\n`,
            ))
          }
          resolveStreamReady()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    ),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await streamReady

  const send = (event: object) => {
    if (!pushEvent) throw new Error('Grill event stream is not ready')
    pushEvent(event)
  }
  const progress = (seq: number, stage: string, label?: string) => ({
    id: `progress_${seq}`,
    seq,
    kind: 'progress',
    at: `2026-12-08T10:00:${String(seq).padStart(2, '0')}Z`,
    by: null,
    payload: {
      turn_id: 'turn_current',
      stage,
      ...(label === undefined ? {} : { label }),
    },
  })

  send(progress(1, 'thinking', 'Private reasoning text'))
  expect(await within(log).findByRole('status')).toHaveTextContent('Thinking')
  expect(log).not.toHaveTextContent('Private reasoning text')
  send(progress(2, 'intent', 'Investigating package docs'))
  expect(await within(log).findByText('Investigating package docs')).toBeVisible()
  expect(log).not.toHaveTextContent('Thinking')
  expect(log.querySelector('details')).toHaveAttribute('open')

  send({
    id: 'assistant_reply',
    seq: 3,
    kind: 'message',
    at: '2026-12-08T10:00:03Z',
    by: null,
    payload: { turn_id: 'turn_current', role: 'assistant', text: 'Here is the update.' },
  })
  expect(await within(log).findByText('Here is the update.')).toBeVisible()
  const reply = within(log).getByText('Here is the update.')
  await waitFor(() => expect(log.querySelector('details')).not.toHaveAttribute('open'))

  send(progress(4, 'skill', 'Using skill'))
  expect(await within(log).findByText('Using skill', { exact: true })).toBeVisible()
  send(progress(5, 'skill', 'Using foundation-guide'))
  const status = await within(log).findByText('Using skill: foundation-guide')
  expect(status).toBeVisible()
  expect(reply.compareDocumentPosition(status) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(log).queryByText('Using skill', { exact: true })).not.toBeInTheDocument()
  // Activity after the reply starts a new group below it; the earlier, now empty one is gone.
  const groups = log.querySelectorAll('details')
  expect(groups).toHaveLength(1)
  expect(groups[0]).toHaveAttribute('open')
  send(progress(6, 'unknown', 'Do not render this'))
  expect(log).not.toHaveTextContent('Do not render this')
  expect(within(log).getAllByRole('status')).toHaveLength(1)
})

it('shows the agent plan, reasoning summary and subagent activity in the activity group', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_rich',
        seq: 1,
        status: 'running',
        payload: { text: 'Work' },
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:00Z',
      }],
      events: [
        {
          id: 'event_plan',
          seq: 1,
          kind: 'progress',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: {
            turn_id: 'turn_rich',
            stage: 'plan',
            label: 'Plan',
            items: [
              { text: 'Read the docs', status: 'completed' },
              { text: 'Draft the brief', status: 'in_progress' },
            ],
          },
        },
        {
          id: 'event_thinking',
          seq: 2,
          kind: 'progress',
          at: '2026-12-08T10:00:02Z',
          by: null,
          payload: {
            turn_id: 'turn_rich',
            stage: 'thinking',
            label: 'Thinking',
            detail: 'Comparing the two presets.',
          },
        },
        {
          id: 'event_subagent',
          seq: 3,
          kind: 'activity',
          at: '2026-12-08T10:00:03Z',
          by: null,
          payload: {
            turn_id: 'turn_rich',
            label: 'Delegate to subagent',
            category: 'subagent',
            count: 1,
            state: 'running',
            description: 'Survey docs',
          },
        },
        {
          id: 'event_nested',
          seq: 4,
          kind: 'activity',
          at: '2026-12-08T10:00:04Z',
          by: null,
          payload: {
            turn_id: 'turn_rich',
            label: 'Read file',
            category: 'read',
            count: 1,
            state: 'running',
            subagent: true,
          },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(within(log).getByText('Plan · 1/2 done')).toBeVisible()
  expect(within(log).getByText('Draft the brief')).toBeVisible()
  expect(within(log).getByText('Thinking')).toBeVisible()
  expect(within(log).getByText('Comparing the two presets.')).toBeInTheDocument()
  expect(within(log).getByText((_, element) =>
    element?.tagName === 'P' && element.textContent === 'Working: Delegate to subagent · Survey docs',
  )).toBeVisible()
  expect(within(log).getByText('Working: Read file').parentElement).toHaveClass('ml-4')
  expect(log.querySelector('summary')).toHaveTextContent('Read 1 file · Delegated 1 task')
})

it('shows tool results, notices, background tasks and changed files in order', async () => {
  mockDocumentRoutes()
  const at = (n: number) => `2026-12-08T10:00:${String(n).padStart(2, '0')}Z`
  const progress = (seq: number, payload: Record<string, unknown>) => ({
    id: `event_${seq}`,
    seq,
    kind: 'progress',
    at: at(seq),
    by: null,
    payload: { turn_id: 'turn_detail', ...payload },
  })
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_detail',
        seq: 1,
        status: 'completed',
        payload: { text: 'Work' },
        result: null,
        created_at: at(0),
        updated_at: at(9),
      }],
      events: [
        progress(1, { stage: 'notice', category: 'model', severity: 'info', label: 'Model: claude-x' }),
        progress(2, { stage: 'task', task_id: 't1', label: 'Survey docs', state: 'completed', detail: 'Found 3 gaps', tool_uses: 4 }),
        {
          id: 'event_3',
          seq: 3,
          kind: 'activity',
          at: at(3),
          by: null,
          payload: {
            turn_id: 'turn_detail',
            label: 'Search files',
            category: 'search',
            count: 1,
            state: 'done',
            query: 'TODO',
            result: { hits: 2 },
          },
        },
        {
          id: 'event_4',
          seq: 4,
          kind: 'activity',
          at: at(4),
          by: null,
          payload: {
            turn_id: 'turn_detail',
            label: 'Run command',
            category: 'command',
            count: 1,
            state: 'failed',
            result: { exit_code: 2, output: 'boom', error: 'Exit code 2 boom' },
          },
        },
        progress(5, { stage: 'notice', category: 'denied', severity: 'warning', label: 'Permission denied: Bash', detail: 'rm x' }),
        {
          id: 'event_6',
          seq: 6,
          kind: 'message',
          at: at(6),
          by: null,
          payload: { turn_id: 'turn_detail', role: 'assistant', text: 'All done.' },
        },
        progress(7, { stage: 'files', label: 'Files changed', items: [{ path: '.intention/goal/problem.md', action: 'created' }] }),
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(within(log).getByText('Model: claude-x')).toBeInTheDocument()
  expect(within(log).getByText(/Survey docs/)).toBeInTheDocument()
  expect(within(log).getByText(/Found 3 gaps/)).toBeInTheDocument()
  expect(within(log).getByText((_, element) =>
    element?.tagName === 'P' && element.textContent?.includes('Completed: Search files · 2 hits'),
  )).toBeInTheDocument()
  expect(within(log).getByText((_, element) =>
    element?.tagName === 'P' && element.textContent?.includes('Failed: Run command · Exit status: 2'),
  )).toBeInTheDocument()
  expect(within(log).getByText('boom')).toBeInTheDocument()
  expect(log).not.toHaveTextContent('TODO')
  expect(within(log).getByText('boom')).toBeInTheDocument()
  const denied = within(log).getByText(/Permission denied: Bash/)
  const reply = within(log).getByText('All done.')
  const files = within(log).getByRole('button', { name: 'Open .intention/goal/problem.md' })
  expect(denied.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(reply.compareDocumentPosition(files) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(within(log).getByText('Publish to main')).toBeInTheDocument() // the hint under the files
})

it('shows a reply being written until the finished message arrives', async () => {
  mockDocumentRoutes()
  const chunk = (seq: number, index: number, text: string) => ({
    id: `event_${seq}`,
    seq,
    kind: 'progress',
    at: `2026-12-08T10:00:0${seq}Z`,
    by: null,
    payload: { turn_id: 'turn_stream', stage: 'stream', message_id: 'm1', index, text },
  })
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_stream',
        seq: 1,
        status: 'running',
        payload: { text: 'Work' },
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:00Z',
      }],
      events: [chunk(1, 0, 'Let me '), chunk(2, 1, 'think about it')],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const writing = within(log).getByLabelText('Agent message (writing)')
  expect(writing).toHaveTextContent('Let me think about it')
  expect(writing).toHaveAttribute('aria-busy', 'true')
})

it('shows a question being prepared instead of its raw JSON while it streams', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_q',
        seq: 1,
        status: 'running',
        payload: { text: 'Work' },
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:00Z',
      }],
      events: [{
        id: 'event_1',
        seq: 1,
        kind: 'progress',
        at: '2026-12-08T10:00:01Z',
        by: null,
        payload: {
          turn_id: 'turn_q', stage: 'stream', message_id: 'm1', index: 0,
          text: 'One thing first.\n```grill-question\n{"type": "single_select", "qu',
        },
      }],
    })),
  )
  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const writing = within(log).getByLabelText('Agent message (writing)')
  expect(writing).toHaveTextContent('One thing first.')
  expect(writing).toHaveTextContent('Preparing a question…')
  expect(writing).not.toHaveTextContent('single_select')
})

it('leaves no empty group behind for a finished turn that only showed a Thinking status', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_done',
        seq: 1,
        status: 'completed',
        payload: { text: 'Work' },
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:05Z',
      }],
      events: [
        {
          id: 'event_1', seq: 1, kind: 'progress', at: '2026-12-08T10:00:01Z', by: null,
          payload: { turn_id: 'turn_done', stage: 'thinking', label: 'Thinking' },
        },
        {
          id: 'event_2', seq: 2, kind: 'message', at: '2026-12-08T10:00:02Z', by: null,
          payload: { turn_id: 'turn_done', role: 'assistant', text: 'All set.' },
        },
      ],
    })),
  )
  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(await within(log).findByText('All set.')).toBeVisible()
  expect(log.querySelector('details')).toBeNull()
})

it('keeps reasoning text after the agent moves on and replies', async () => {
  mockDocumentRoutes()
  const at = (n: number) => `2026-12-08T10:00:${String(n).padStart(2, '0')}Z`
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_reason',
        seq: 1,
        status: 'completed',
        payload: { text: 'Work' },
        result: null,
        created_at: at(0),
        updated_at: at(5),
      }],
      events: [
        {
          id: 'event_1',
          seq: 1,
          kind: 'progress',
          at: at(1),
          by: null,
          payload: { turn_id: 'turn_reason', stage: 'thinking', label: 'Thinking', detail: '**Weighing presets** I am comparing two presets.' },
        },
        {
          id: 'event_2',
          seq: 2,
          kind: 'progress',
          at: at(2),
          by: null,
          payload: { turn_id: 'turn_reason', stage: 'intent', label: 'Checking docs' },
        },
        {
          id: 'event_3',
          seq: 3,
          kind: 'message',
          at: at(3),
          by: null,
          payload: { turn_id: 'turn_reason', role: 'assistant', text: 'Done.' },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(within(log).getByText('Weighing presets')).toBeInTheDocument() // the heading titles it
  expect(within(log).getByText('I am comparing two presets.')).toBeInTheDocument()
  expect(log.querySelector('summary')).toHaveTextContent('Reasoning')
})

it('shows generic elapsed working time without exposing reasoning', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_running',
        seq: 1,
        status: 'running',
        payload: { text: 'Start the work' },
        result: null,
        created_at: new Date(Date.now() - 70_000).toISOString(),
        updated_at: new Date(Date.now() - 70_000).toISOString(),
      }],
    })),
  )

  renderApp(null, { route: ROUTE })
  expect(await screen.findByRole('timer', { name: 'Agent working time' })).toHaveTextContent(
    /^Working · 1m \d+s$/,
  )
})

it('replaces Send with a stoppable progress control while the agent is working', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  let turnActive = false
  const turn = {
    id: 'turn_2',
    seq: 1,
    status: 'running',
    payload: { text: 'Continue the project' },
    result: null,
    created_at: '2026-12-08T10:00:00Z',
    updated_at: '2026-12-08T10:00:00Z',
  }
  server.use(
    http.get(API, () => HttpResponse.json({ ...sessionView, turns: turnActive ? [turn] : [] })),
    http.post(`${API}/sessions/:id/messages`, () => {
      turnActive = true
      return HttpResponse.json({ id: 'turn_2', seq: 1, status: 'queued' }, { status: 202 })
    }),
    http.post(`${API}/sessions/:id/stop`, () => {
      turnActive = false
      return HttpResponse.json({ ...sessionView, turns: [{ ...turn, status: 'stopped' }] })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.type(await screen.findByRole('textbox', { name: 'Message the Grill' }), 'Continue the project')
  const sendButton = screen.getByRole('button', { name: 'Send' })
  await user.click(sendButton)

  const stopButton = await screen.findByRole('button', { name: 'Stop agent response' })
  expect(stopButton).toBe(sendButton)
  expect(stopButton).toHaveTextContent('Stop')
  expect(stopButton).toHaveAttribute('aria-busy', 'true')
  expect(stopButton.querySelector('span[aria-hidden="true"]')).toHaveClass('motion-safe:animate-pulse')
  expect(screen.queryByRole('button', { name: 'Send' })).not.toBeInTheDocument()

  await user.click(stopButton)
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop agent response' })).not.toBeInTheDocument())
  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
})

it('keeps the message and attachment draft when an upload fails', async () => {
  mockMobileViewport()
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({ session: null, spend_usd: 0 })),
    http.post(`${API}/sessions`, () => HttpResponse.json(sessionView, { status: 201 })),
    http.post(`${API}/sessions/:id/attachments`, () =>
      HttpResponse.json({ detail: 'Upload unavailable' }, { status: 500 }),
    ),
  )
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  const intention = await screen.findByRole('textbox', { name: 'Project intention' })
  await user.type(intention, 'Review this project brief')
  await user.upload(
    screen.getByLabelText('Choose files'),
    new File(['Context'], 'brief.md', { type: 'text/markdown' }),
  )
  await user.click(screen.getByRole('button', { name: 'Start Grill' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('Upload unavailable')
  expect(screen.getByRole('textbox', { name: 'Message the Grill' })).toHaveValue('Review this project brief')
  expect(screen.getByRole('list', { name: 'Attached files' })).toHaveTextContent('brief.md')
})

it('reconciles_optimistic_message_when_event_precedes_response', async () => {
  mockDocumentRoutes()
  let pushEvent: ((event: object) => void) | undefined
  let resolveStreamReady!: () => void
  let resolveResponse!: (response: Response) => void
  const streamReady = new Promise<void>((resolve) => {
    resolveStreamReady = resolve
  })
  const response = new Promise<Response>((resolve) => {
    resolveResponse = resolve
  })
  const question = {
    type: 'confirm',
    question: 'Should blank entries be rejected?',
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        {
          id: 'old-answer',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: {
            role: 'user',
            text: 'Question: Should blank entries be rejected?\nAnswer: Yes',
            attachments: [],
          },
        },
        {
          id: 'question-to-answer',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: {
            role: 'assistant',
            text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
          },
        },
      ],
    })),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(new ReadableStream<Uint8Array>({
        start(controller) {
          pushEvent = (event) => {
            controller.enqueue(new TextEncoder().encode(
              `event: grill_event\ndata: ${JSON.stringify(event)}\n\n`,
            ))
          }
          resolveStreamReady()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    ),
    http.post(`${API}/sessions/:id/messages`, () => response),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  await streamReady
  const questionCard = await screen.findByRole('group', {
    name: 'Agent question: Should blank entries be rejected?',
  })
  expect(questionCard).toBeVisible()
  expect(within(questionCard).getByRole('button', { name: 'Yes' })).toBeEnabled()

  await user.click(await screen.findByRole('button', { name: 'Yes' }))

  await waitFor(() => expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(2))
  expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(2)

  if (!pushEvent) throw new Error('Grill event stream is not ready')
  pushEvent({
    id: 'new-answer',
    seq: 3,
    kind: 'message',
    at: '2026-12-08T10:00:02Z',
    by: null,
    payload: {
      role: 'user',
      text: 'Question: Should blank entries be rejected?\nAnswer: Yes',
      attachments: [],
    },
  })

  await waitFor(() => expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(2))

  resolveResponse(HttpResponse.json({ id: 'turn_answer' }, { status: 202 }))
  await waitFor(() => expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(2))
})

it('keeps rapid optimistic answers in submission order', async () => {
  mockDocumentRoutes()
  const questions = ['Is the first choice correct?', 'Is the second choice correct?']
  let requests = 0
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: questions.map((question, index) => ({
        id: `question-${index + 1}`,
        seq: index + 1,
        kind: 'message',
        at: `2026-12-08T10:00:0${index}Z`,
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify({ type: 'confirm', question })}\n\`\`\``,
        },
      })),
    })),
    http.post(`${API}/sessions/:id/messages`, () => {
      requests += 1
      return HttpResponse.json({ id: `turn-${requests}` }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const firstQuestion = await screen.findByRole('group', {
    name: 'Agent question: Is the first choice correct?',
  })
  const secondQuestion = screen.getByRole('group', {
    name: 'Agent question: Is the second choice correct?',
  })

  await user.click(within(firstQuestion).getByRole('button', { name: 'Yes' }))
  await waitFor(() => expect(requests).toBe(1))
  await user.click(within(secondQuestion).getByRole('button', { name: 'Yes' }))

  await waitFor(() => expect(requests).toBe(2))
  const submittedMessages = within(log).getAllByRole('article', { name: 'Your message' })
  expect(submittedMessages).toHaveLength(2)
  expect(submittedMessages[0]).toHaveTextContent('Question: Is the first choice correct?')
  expect(submittedMessages[1]).toHaveTextContent('Question: Is the second choice correct?')
})

it('retains_failed_message_and_retries_with_same_key', async () => {
  mockDocumentRoutes()
  let pushEvent: ((event: object) => void) | undefined
  let resolveStreamReady!: () => void
  const streamReady = new Promise<void>((resolve) => {
    resolveStreamReady = resolve
  })
  const requests: unknown[] = []
  server.use(
    http.get(API, () => HttpResponse.json(sessionView)),
    http.get(`${API}/sessions/:id/events`, () =>
      new HttpResponse(new ReadableStream<Uint8Array>({
        start(controller) {
          pushEvent = (event) => {
            controller.enqueue(new TextEncoder().encode(
              `event: grill_event\ndata: ${JSON.stringify(event)}\n\n`,
            ))
          }
          resolveStreamReady()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    ),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      requests.push(await request.json())
      if (requests.length === 1) {
        return HttpResponse.json({ detail: 'The service is temporarily unavailable.' }, { status: 503 })
      }
      return HttpResponse.json({ id: 'turn_retry' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await streamReady
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const draft = await screen.findByRole('textbox', { name: 'Message the Grill' })
  await user.type(draft, 'Continue with the recommended approach')
  await user.click(screen.getByRole('button', { name: 'Send' }))

  expect(await screen.findByRole('alert', { name: 'Message failed to send' })).toHaveTextContent(
    'The service is temporarily unavailable.',
  )
  expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(1)
  expect(within(log).getByRole('button', { name: 'Retry' })).toBeVisible()

  await user.click(within(log).getByRole('button', { name: 'Retry' }))
  await waitFor(() => expect(requests).toHaveLength(2))
  expect(requests[1]).toEqual(requests[0])

  if (!pushEvent) throw new Error('Grill event stream is not ready')
  pushEvent({
    id: 'retry-event',
    seq: 1,
    kind: 'message',
    at: '2026-12-08T10:00:02Z',
    by: null,
    payload: {
      role: 'user',
      text: 'Continue with the recommended approach',
      attachments: [],
      turn_id: 'turn_retry',
    },
  })
  await waitFor(() => expect(within(log).getAllByRole('article', { name: 'Your message' })).toHaveLength(1))
  expect(within(log).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
})

it('does not carry a failed optimistic message across a session change', async () => {
  mockDocumentRoutes()
  const otherSessionView = {
    ...sessionView,
    session: { ...sessionView.session, id: 'grill_other', intention: 'Build a billing dashboard' },
    events: [{
      id: 'other-session-message',
      seq: 1,
      kind: 'message',
      at: '2026-12-08T10:00:00Z',
      by: null,
      payload: { role: 'assistant', text: 'Conversation for the new session' },
    }],
  }
  let activeView: typeof sessionView | typeof otherSessionView = sessionView
  server.use(
    http.get(API, () => HttpResponse.json(activeView)),
    http.post(`${API}/sessions/:id/messages`, ({ params }) =>
      params.id === 'grill_1'
        ? HttpResponse.json({ detail: 'The service is temporarily unavailable.' }, { status: 503 })
        : HttpResponse.json({ id: 'new_session_turn' }, { status: 202 }),
    ),
  )

  const user = userEvent.setup()
  const { queryClient } = renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  const draft = await screen.findByRole('textbox', { name: 'Message the Grill' })
  await user.type(draft, 'A failed message from the old project')
  await user.click(screen.getByRole('button', { name: 'Send' }))

  expect(await screen.findByRole('alert', { name: 'Message failed to send' })).toBeVisible()
  expect(within(log).getByRole('button', { name: 'Retry' })).toBeVisible()

  activeView = otherSessionView
  await act(async () => {
    await queryClient.invalidateQueries({
      queryKey: ['srv', 'srv_demo', 'repo', REPO, 'grill', 'active'],
    })
  })
  expect(await screen.findByText('Conversation for the new session')).toBeVisible()
  const newLog = screen.getByRole('log', { name: 'Grill conversation' })
  expect(newLog).toBe(log)
  expect(within(newLog).queryByText('A failed message from the old project')).not.toBeInTheDocument()
  expect(within(newLog).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()

  const newDraft = await screen.findByRole('textbox', { name: 'Message the Grill' })
  await user.type(newDraft, 'A message for the new session')
  await user.click(screen.getByRole('button', { name: 'Send' }))
  const userMessages = await within(newLog).findAllByRole('article', { name: 'Your message' })
  expect(userMessages).toHaveLength(1)
  expect(userMessages[0]).toHaveTextContent('A message for the new session')
})

it('renders an agent confirmation as a card and sends its answer immediately', async () => {
  mockDocumentRoutes()
  let sent: unknown
  let requests = 0
  const question = {
    type: 'confirm',
    question: 'Should blank entries be rejected?',
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-1',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
        },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      requests += 1
      sent = await request.json()
      return HttpResponse.json({ id: 'turn_3' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  await user.click(await screen.findByRole('button', { name: 'Yes' }))

  await waitFor(() =>
    expect(sent).toMatchObject({
      text: 'Question: Should blank entries be rejected?\nAnswer: Yes',
      attachments: [],
    }),
  )
  const card = screen.getByRole('group', {
    name: 'Agent question: Should blank entries be rejected?',
  })
  await waitFor(() => expect(within(card).getByRole('button', { name: 'Yes' })).toBeDisabled())
  expect(within(card).getByRole('button', { name: 'No' })).toBeDisabled()
  await user.click(within(card).getByRole('button', { name: 'Yes' }))
  expect(requests).toBe(1)
})

it('keeps a failed question answer editable and locks it after a successful resend', async () => {
  mockDocumentRoutes()
  const sent: unknown[] = []
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-1',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: '```grill-question\n{"type":"confirm","question":"Should blank entries be rejected?"}\n```',
        },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent.push(await request.json())
      return sent.length === 1
        ? HttpResponse.json({ detail: 'The service is temporarily unavailable.' }, { status: 503 })
        : HttpResponse.json({ id: 'turn_resend' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  const card = await screen.findByRole('group', {
    name: 'Agent question: Should blank entries be rejected?',
  })

  await user.click(within(card).getByRole('button', { name: 'Yes' }))
  expect(await screen.findByRole('alert', { name: 'Message failed to send' })).toBeVisible()
  expect(within(card).getByRole('button', { name: 'Yes' })).toBeEnabled()
  expect(within(card).getByRole('button', { name: 'No' })).toBeEnabled()

  await user.click(within(card).getByRole('button', { name: 'No' }))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1]).toMatchObject({
    text: 'Question: Should blank entries be rejected?\nAnswer: No',
    attachments: [],
  })
  await waitFor(() => expect(within(card).getByRole('button', { name: 'No' })).toBeDisabled())
})

it('disables question cards answered in the event history', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        {
          id: 'question-1',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: {
            role: 'assistant',
            text: '```grill-question\n{"type":"confirm","question":"Should blank entries be rejected?"}\n```',
          },
        },
        {
          id: 'answer-1',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: {
            role: 'user',
            text: 'Question: Should blank entries be rejected?\nAnswer: Yes',
            attachments: [],
          },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })
  const card = await screen.findByRole('group', {
    name: 'Agent question: Should blank entries be rejected?',
  })
  expect(within(card).getByRole('button', { name: 'Yes' })).toBeDisabled()
  expect(within(card).getByRole('button', { name: 'No' })).toBeDisabled()
  expect(screen.getByRole('group', { name: 'Agent question: Should blank entries be rejected?' })).toBeVisible()
  expect(screen.getAllByRole('article', { name: 'Your message' })).toHaveLength(1)
})

it('requires an explicit send for multi-select cards and submits the selected values', async () => {
  mockDocumentRoutes()
  let sent: unknown
  const question = {
    type: 'multi_select',
    question: 'Which environments must be supported?',
    options: [{ label: 'Web' }, { label: 'Desktop' }, { label: 'Mobile web' }],
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-2',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
        },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent = await request.json()
      return HttpResponse.json({ id: 'turn_4' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const card = await screen.findByRole('group', {
    name: 'Agent question: Which environments must be supported?',
  })
  await user.click(within(card).getByRole('checkbox', { name: 'Web' }))
  await user.click(within(card).getByRole('checkbox', { name: 'Desktop' }))
  await user.type(within(card).getByRole('textbox', { name: 'Additional notes / override' }), 'Include tablets.')
  expect(sent).toBeUndefined()
  await user.click(within(card).getByRole('button', { name: 'Send answer' }))

  await waitFor(() =>
    expect(sent).toMatchObject({
      text: 'Question: Which environments must be supported?\nAnswer: Web, Desktop\nAdditional notes: Include tablets.',
      attachments: [],
    }),
  )
})

it('renders bounded values, dates, ratings, rankings, and open-text question cards', async () => {
  mockDocumentRoutes()
  const questions = [
    { type: 'number', question: 'Maximum upload size?', minimum: 1, maximum: 100, unit: 'MiB' },
    { type: 'date', question: 'When should the pilot start?' },
    { type: 'rating', question: 'How important is reliability?', minimum: 1, maximum: 5 },
    { type: 'rank', question: 'Rank these priorities.', options: [{ label: 'Reliability' }, { label: 'Speed' }] },
    { type: 'text', question: 'What should happen if storage fails?', format: 'code' },
  ]
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-3',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: questions.map((question) =>
            `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
          ).join('\n\n'),
        },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('spinbutton', { name: 'Maximum upload size?' })).toHaveAttribute('max', '100')
  expect(screen.getByLabelText('When should the pilot start?')).toHaveAttribute('type', 'date')
  expect(screen.getByRole('button', { name: 'Rate 1' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Move Speed up' })).toBeVisible()
  const textCard = screen.getByRole('group', {
    name: 'Agent question: What should happen if storage fails?',
  })
  expect(within(textCard).getByRole('textbox', { name: 'Your answer' })).toBeVisible()
  expect(within(textCard).getByRole('button', { name: 'Send answer' })).toBeDisabled()
})

it('still shows text questions without a format and selects with five options', async () => {
  mockDocumentRoutes()
  const message = (seq: number, body: object) => ({
    id: `q-${seq}`, seq, kind: 'message', at: '2026-12-08T10:00:00Z', by: null,
    payload: { role: 'assistant', text: '```grill-question\n' + JSON.stringify(body) + '\n```' },
  })
  const options = ['A', 'B', 'C', 'D', 'E'].map((label) => ({ label }))
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        message(1, { type: 'text', question: 'Which provider first?' }),
        message(2, { type: 'multi_select', question: 'Which details?', options }),
      ],
    })),
  )
  renderApp(null, { route: ROUTE })
  const log = await screen.findByRole('log', { name: 'Grill conversation' })
  expect(await within(log).findByText('Which provider first?')).toBeVisible()
  expect(within(log).getByText('Which details?')).toBeVisible()
  expect(log).not.toHaveTextContent('could not be displayed')
})

it('announces malformed question cards and preserves other agent text', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-invalid',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: 'The answer is still open.\n\n```grill-question\n{"type":"single_select","question":"Which approach?","options":[{"label":"A","recommended":true},{"label":"B","recommended":true}]}\n```',
        },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  const agentMessage = await screen.findByRole('article', { name: 'Agent message' })
  expect(agentMessage).toHaveTextContent('The answer is still open.')
  expect(agentMessage).toHaveTextContent('A question card could not be displayed')
})

it('turns plain-text alternatives into clickable choices and keeps open questions as text cards', async () => {
  mockDocumentRoutes()
  let sent: unknown
  const context =
    'I interpreted “edi” as edit and updated .intention/goal/problem.md and stakeholders.md. I added an open question about the editing interaction.'
  const question =
    'Should users edit tasks inline, or select an Edit action? How should they save or cancel a change?'
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'plain-question',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: { role: 'assistant', text: `${context}\n\n${question}` },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent = await request.json()
      return HttpResponse.json({ id: 'turn_choice' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const choiceCard = await screen.findByRole('group', {
    name: 'Agent question: Should users edit tasks inline, or select an Edit action?',
  })
  expect(within(choiceCard).getByRole('radio', { name: 'Edit tasks inline' })).toBeVisible()
  expect(within(choiceCard).getByRole('radio', { name: 'Select an Edit action' })).toBeVisible()
  const openQuestion = screen.getByRole('group', {
    name: 'Agent question: How should they save or cancel a change?',
  })
  expect(within(openQuestion).getByRole('textbox', { name: 'Your answer' })).toBeVisible()
  expect(screen.getByRole('article', { name: 'Agent message' })).toHaveTextContent(context)

  await user.click(within(choiceCard).getByRole('radio', { name: 'Select an Edit action' }))
  await user.click(within(choiceCard).getByRole('button', { name: 'Send answer' }))
  await waitFor(() =>
    expect(sent).toMatchObject({
      text: `Question: Should users edit tasks inline, or select an Edit action?\nAnswer: Select an Edit action`,
      attachments: [],
    }),
  )
})

it('shows Waiting for user for the latest agent question even if activity follows', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        {
          id: 'question-pending',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: {
            role: 'assistant',
            text: '```grill-question\n{"type":"confirm","question":"Should blank entries be rejected?"}\n```',
          },
        },
        {
          id: 'activity-after-question',
          seq: 2,
          kind: 'activity',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: {
            turn_id: 'turn_1',
            action: 'read',
            path: '.intention/goal/problem.md',
            state: 'completed',
          },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })

  const status = await screen.findByRole('status', { name: 'Waiting for user' })
  expect(status).toBeVisible()
  expect(screen.getByRole('heading', { name: /Conversation/ })).toContainElement(status)
})

it('shows Waiting for user for a trailing plain-text question', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'plain-question-pending',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('status', { name: 'Waiting for user' })).toBeVisible()
})

it('clears Waiting for user after a user replies to a plain-text question', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        {
          id: 'plain-question-pending',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
        },
        {
          id: 'question-answer',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { role: 'user', text: 'Yes, reject them.' },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('article', { name: 'Your message' })).toBeVisible()
  expect(screen.queryByRole('status', { name: 'Waiting for user' })).not.toBeInTheDocument()
})

it('clears Waiting for user when the latest agent message has no question', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [
        {
          id: 'question-before-statement',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
        },
        {
          id: 'agent-statement',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:01Z',
          by: null,
          payload: { role: 'assistant', text: 'I have updated the project documents.' },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByText('I have updated the project documents.')).toBeVisible()
  expect(screen.queryByRole('status', { name: 'Waiting for user' })).not.toBeInTheDocument()
})

it('hides Waiting for user in an archived session', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      session: { ...sessionView.session, status: 'archived' },
      events: [{
        id: 'question-in-archived-session',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('article', { name: 'Agent message' })).toBeVisible()
  expect(screen.queryByRole('status', { name: 'Waiting for user' })).not.toBeInTheDocument()
})

it.each(['queued', 'running'] as const)(
  'hides Waiting for user while the agent turn is %s',
  async (status) => {
    mockDocumentRoutes()
    server.use(
      http.get(API, () => HttpResponse.json({
        ...sessionView,
        turns: [{
          id: 'turn_active',
          seq: 1,
          status,
          payload: { text: 'Should blank entries be rejected?' },
          result: null,
          created_at: '2026-12-08T10:00:00Z',
          updated_at: '2026-12-08T10:00:00Z',
        }],
        events: [{
          id: 'question-during-active-turn',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:00Z',
          by: null,
          payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
        }],
      })),
    )

    renderApp(null, { route: ROUTE })

    expect(await screen.findByRole('article', { name: 'Agent message' })).toHaveTextContent(
      'Should blank entries be rejected?',
    )
    const working = await screen.findByRole('status', { name: 'Working' })
    expect(working).toBeVisible()
    expect(working).toHaveClass('normal-case')
    expect(screen.getByRole('heading', { name: /Conversation/ })).toContainElement(working)
    expect(working.querySelector('[aria-hidden="true"]')).toHaveClass(
      'motion-safe:animate-pulse',
      'motion-reduce:animate-none',
    )
    expect(screen.queryByRole('status', { name: 'Waiting for user' })).not.toBeInTheDocument()
  },
)

it('shows Done after the latest completed turn ends with an agent statement', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_done',
        seq: 1,
        status: 'completed',
        payload: {},
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:10Z',
      }],
      events: [{
        id: 'agent-done',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:10Z',
        by: null,
        payload: { role: 'assistant', text: 'I completed the document updates.' },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  const done = await screen.findByRole('status', { name: 'Done' })
  expect(done).toBeVisible()
  expect(screen.getByRole('heading', { name: /Conversation/ })).toContainElement(done)
  expect(done.parentElement).toHaveClass('inline-flex')
})

it('does not show Done when a user message is newer than the completed agent reply', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_done',
        seq: 1,
        status: 'completed',
        payload: {},
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:10Z',
      }],
      events: [
        {
          id: 'agent-done-before-reply',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:10Z',
          by: null,
          payload: { role: 'assistant', text: 'I completed the document updates.' },
        },
        {
          id: 'user-latest',
          seq: 2,
          kind: 'message',
          at: '2026-12-08T10:00:11Z',
          by: null,
          payload: { role: 'user', text: 'Please continue with the next section.' },
        },
      ],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('article', { name: 'Your message' })).toBeVisible()
  expect(screen.queryByRole('status', { name: 'Done' })).not.toBeInTheDocument()
})

it('shows Waiting for user instead of Done when the completed agent reply asks a question', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      turns: [{
        id: 'turn_question',
        seq: 1,
        status: 'completed',
        payload: {},
        result: null,
        created_at: '2026-12-08T10:00:00Z',
        updated_at: '2026-12-08T10:00:10Z',
      }],
      events: [{
        id: 'agent-question',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:10Z',
        by: null,
        payload: { role: 'assistant', text: 'Should blank entries be rejected?' },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  expect(await screen.findByRole('status', { name: 'Waiting for user' })).toBeVisible()
  expect(screen.queryByRole('status', { name: 'Done' })).not.toBeInTheDocument()
})

it.each(['failed', 'stopped', 'needs_reconciliation'] as const)(
  'hides the Conversation status for a %s latest turn',
  async (status) => {
    mockDocumentRoutes()
    server.use(
      http.get(API, () => HttpResponse.json({
        ...sessionView,
        turns: [{
          id: 'turn_not_done',
          seq: 1,
          status,
          payload: {},
          result: null,
          created_at: '2026-12-08T10:00:00Z',
          updated_at: '2026-12-08T10:00:10Z',
        }],
        events: [{
          id: 'agent-after-turn',
          seq: 1,
          kind: 'message',
          at: '2026-12-08T10:00:10Z',
          by: null,
          payload: { role: 'assistant', text: 'The current attempt did not complete.' },
        }],
      })),
    )

    renderApp(null, { route: ROUTE })

    expect(await screen.findByRole('article', { name: 'Agent message' })).toHaveTextContent(
      'The current attempt did not complete.',
    )
    expect(screen.queryByRole('status', { name: 'Working' })).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Waiting for user' })).not.toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Done' })).not.toBeInTheDocument()
  },
)

it('visibly marks a recommended choice and its rationale', async () => {
  mockDocumentRoutes()
  const question = {
    type: 'single_select',
    question: 'Choose an editing interaction',
    options: [
      { label: 'Edit inline' },
      {
        label: 'Use an **explicit** Edit action',
        description: 'Keeps viewing separate from editing and gives a clear Save/Cancel flow.',
        recommended: true,
      },
    ],
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'recommended-choice',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
        },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  const card = await screen.findByRole('group', { name: 'Agent question: Choose an editing interaction' })
  const recommended = within(card).getByRole('radio', {
    name: /Use an explicit Edit action/,
  })
  expect(recommended).toBeVisible()
  const recommendationBadge = within(card).getByText('Recommended')
  expect(recommendationBadge).toHaveClass('bg-attention-tint', 'text-attention-ink', 'text-xs')
  expect(within(card).getByText(
    'Keeps viewing separate from editing and gives a clear Save/Cancel flow.',
  )).toBeVisible()
})

it('renders Markdown in question-card prompts and option details', async () => {
  mockDocumentRoutes()
  const question = {
    type: 'single_select',
    question: 'Choose **one** editing interaction',
    options: [
      {
        label: 'Use an **explicit** Edit action',
        description: 'Keeps **viewing** separate from editing.',
        recommended: true,
      },
      { label: 'Edit inline' },
    ],
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'markdown-choice',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
        },
      }],
    })),
  )

  renderApp(null, { route: ROUTE })

  const card = await screen.findByRole('group', {
    name: 'Agent question: Choose one editing interaction',
  })
  expect(within(card).getByText('one', { selector: 'strong' })).toBeVisible()
  expect(within(card).getByText('viewing', { selector: 'strong' })).toBeVisible()
  expect(within(card).getByText('explicit', { selector: 'strong' })).toBeVisible()
})

it('submits single choice, number, date, rating, and ranking card answers', async () => {
  mockDocumentRoutes()
  const sent: { text: string }[] = []
  const questions = [
    { type: 'single_select', question: 'Which launch path?', options: [{ label: 'Pilot' }, { label: 'Full launch' }] },
    { type: 'number', question: 'Maximum upload size?', minimum: 1, maximum: 100, unit: 'MiB' },
    { type: 'date', question: 'When should the pilot start?' },
    { type: 'rating', question: 'How important is reliability?', minimum: 1, maximum: 5 },
    { type: 'rank', question: 'Rank these priorities.', options: [{ label: 'Reliability' }, { label: 'Speed' }] },
  ]
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-answer-types',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: questions.map((question) =>
            `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
          ).join('\n\n'),
        },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent.push(await request.json() as { text: string })
      return HttpResponse.json({ id: `turn_${sent.length}` }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const launchPathCard = await screen.findByRole('group', { name: 'Agent question: Which launch path?' })
  await user.click(within(launchPathCard).getByRole('radio', { name: 'Pilot' }))
  await user.type(
    within(launchPathCard).getByRole('textbox', { name: 'Additional notes / override' }),
    'Start with two customers.',
  )
  expect(sent).toHaveLength(0)
  await user.click(within(launchPathCard).getByRole('button', { name: 'Send answer' }))

  await waitFor(() => expect(sent).toHaveLength(1))
  expect(sent[0].text).toBe(
    'Question: Which launch path?\nAnswer: Pilot\nAdditional notes: Start with two customers.',
  )
  expect(screen.getByRole('group', { name: 'Agent question: Which launch path?' })).toBeVisible()

  const numberCard = screen.getByRole('group', { name: 'Agent question: Maximum upload size?' })
  await user.type(within(numberCard).getByRole('spinbutton'), '42')
  await user.click(within(numberCard).getByRole('button', { name: 'Send answer' }))
  await waitFor(() => expect(sent).toHaveLength(2))
  expect(sent[1].text).toBe('Question: Maximum upload size?\nAnswer: 42 MiB')

  const dateCard = screen.getByRole('group', { name: 'Agent question: When should the pilot start?' })
  await user.type(within(dateCard).getByLabelText('When should the pilot start?'), '2027-01-15')
  await user.click(within(dateCard).getByRole('button', { name: 'Send answer' }))
  await waitFor(() => expect(sent).toHaveLength(3))
  expect(sent[2].text).toBe('Question: When should the pilot start?\nAnswer: 2027-01-15')

  await user.click(screen.getByRole('button', { name: 'Rate 4' }))
  await waitFor(() => expect(sent).toHaveLength(4))
  expect(sent[3].text).toBe('Question: How important is reliability?\nAnswer: 4')

  const rankingCard = screen.getByRole('group', { name: 'Agent question: Rank these priorities.' })
  await user.click(within(rankingCard).getByRole('button', { name: 'Move Speed up' }))
  await user.click(within(rankingCard).getByRole('button', { name: 'Send ranking' }))
  await waitFor(() => expect(sent).toHaveLength(5))
  expect(sent[4].text).toBe('Question: Rank these priorities.\nAnswer: Speed > Reliability')
})

it('submits free-text question cards without using the composer', async () => {
  mockDocumentRoutes()
  let sent: { text: string } | undefined
  const question = {
    type: 'text',
    question: 'What should the audit retention policy be?',
    format: 'text',
  }
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'question-free-text',
        seq: 1,
        kind: 'message',
        at: '2026-12-08T10:00:00Z',
        by: null,
        payload: {
          role: 'assistant',
          text: `\`\`\`grill-question\n${JSON.stringify(question)}\n\`\`\``,
        },
      }],
    })),
    http.post(`${API}/sessions/:id/messages`, async ({ request }) => {
      sent = await request.json() as { text: string }
      return HttpResponse.json({ id: 'turn_free_text' }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })

  const card = await screen.findByRole('group', {
    name: 'Agent question: What should the audit retention policy be?',
  })
  const answer = within(card).getByRole('textbox', { name: 'Your answer' })
  await user.type(answer, 'Retain audit logs for 90 days.')
  expect(sent).toBeUndefined()
  await user.click(within(card).getByRole('button', { name: 'Send answer' }))

  await waitFor(() =>
    expect(sent?.text).toBe(
      'Question: What should the audit retention policy be?\nAnswer: Retain audit logs for 90 days.',
    ),
  )
})

it('warns while the session documents are not published to main', async () => {
  mockDocumentRoutes()
  server.use(http.get(API, () => HttpResponse.json({ ...sessionView, unpublished: true })))
  renderApp(null, { route: ROUTE })
  expect(await screen.findByText(/These documents are not on main yet/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Publish to main' })).toHaveClass('bg-attention-tint')
})

it('shows added and removed lines next to each changed document', async () => {
  mockDocumentRoutes()
  server.use(
    http.get(API, () => HttpResponse.json({
      ...sessionView,
      events: [{
        id: 'files-1', seq: 1, kind: 'progress', at: '2026-12-08T10:00:01Z', by: null,
        payload: {
          turn_id: 't', stage: 'files', label: 'Files changed',
          items: [
            { path: '.intention/goal/glossary.md', action: 'created' },
            { path: '.intention/goal/requirements.md', action: 'created' },
          ],
        },
      }, {
        id: 'files-2', seq: 2, kind: 'progress', at: '2026-12-08T10:00:02Z', by: null,
        payload: {
          turn_id: 't', stage: 'files', label: 'Files changed',
          items: [{ path: '.intention/goal/requirements.md', action: 'edited' }],
        },
      }],
    })),
    http.get(`${API}/sessions/:id/documents`, () =>
      HttpResponse.json({
        source: 'worktree',
        version: 'v2',
        documents: [
          { path: '.intention/goal/problem.md', size: 20, modified: null, change: { added: 4, removed: 1, new: false } },
          { path: '.intention/goal/glossary.md', size: 9, modified: null, change: { added: 7, removed: 0, new: true } },
          { path: '.intention/goal/requirements.md', size: 9, modified: null, change: { added: 3, removed: 0, new: true } },
          { path: '.intention/solution/solution.md', size: 30, modified: null },
        ],
      }),
    ),
  )
  renderApp(null, { route: ROUTE })
  const changed = await screen.findByRole('button', { name: 'Preview .intention/goal/problem.md' })
  expect(within(changed).getByLabelText('4 lines added, 1 removed')).toHaveTextContent('+4 −1')
  const created = screen.getByRole('button', { name: 'Preview .intention/goal/glossary.md' })
  expect(within(created).getByLabelText('New, 7 lines added, 0 removed')).toHaveTextContent('New+7 −0')
  expect(within(created).getByText('New')).toBeInTheDocument()
  const updated = screen.getByRole('button', { name: 'Preview .intention/goal/requirements.md' })
  expect(within(updated).queryByText('New')).not.toBeInTheDocument() // created, then edited
  expect(updated).toHaveTextContent('+3')
  const unchanged = screen.getByRole('button', { name: 'Preview .intention/solution/solution.md' })
  expect(unchanged).not.toHaveTextContent('+')
})
