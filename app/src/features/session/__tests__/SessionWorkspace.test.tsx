import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, describe, expect, it } from 'vitest'
import type { HeaderState, SessionItem, SessionView } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { SessionWorkspace } from '../SessionWorkspace'

const REPO = 'billing-engine-v2'
const base = fixtures.session as SessionView

let current: SessionView
let posts: { path: string; body: unknown }[]

const at = '2026-12-06T09:05:00Z'
const handoff = (decision: Extract<SessionItem, { kind: 'handoff' }>['payload']['decision'] = null): SessionItem => ({
  id: 'itm_h',
  seq: 10,
  chapter: 1,
  kind: 'handoff',
  at,
  by: null,
  run_id: 'run_b1',
  payload: {
    round: 1,
    recap_markdown: 'We agreed on **invoices** issued by Finance.',
    summary_revision: 2,
    fixes: ['Added a non-goal about refunds'],
    decision,
  },
})
const queuedMessage = (text: string): SessionItem => ({
  id: 'itm_q',
  seq: 11,
  chapter: 1,
  kind: 'message',
  at,
  by: fixtures.me.name,
  run_id: null,
  payload: { text, attachments: [], delivery: 'queued' },
})

function withState(state: Partial<HeaderState>, items: SessionItem[] = base.items): SessionView {
  return { ...base, items, state: { ...base.state, ...state } }
}

/** A stream that stays open and says nothing (the page already holds the state). */
const quietStream = () =>
  new HttpResponse(new ReadableStream({ start() {} }), { headers: { 'Content-Type': 'text/event-stream' } })

beforeEach(() => {
  current = withState({})
  posts = []
  const record = (path: string) => async ({ request }: { request: Request }) => {
    const text = await request.text()
    posts.push({ path: new URL(request.url).pathname.replace(`/repos/${REPO}`, ''), body: text ? JSON.parse(text) : null })
    return HttpResponse.json(path === 'view' ? current : { item: current.items[0] })
  }
  server.use(
    http.get(`${DEMO_URL}/repos/:repo/session`, () => HttpResponse.json(current)),
    http.get(`${DEMO_URL}/repos/:repo/session/stream`, quietStream),
    http.get(`${DEMO_URL}/repos/:repo/foundation/documents`, () =>
      HttpResponse.json({ working: [], published: [], published_commit: null }),
    ),
    http.post(`${DEMO_URL}/repos/:repo/session/messages`, record('item')),
    http.post(`${DEMO_URL}/repos/:repo/session/stop`, record('item')),
    http.post(`${DEMO_URL}/repos/:repo/session/handoff/:id`, record('item')),
    http.post(`${DEMO_URL}/repos/:repo/session/new`, record('view')),
    http.post(`${DEMO_URL}/repos/:repo/sessions/:id/restore`, record('view')),
  )
})

const renderWorkspace = () => renderApp(<SessionWorkspace repo={REPO} />)
/** The composer, once /me has said who may write. */
async function composer() {
  const box = await screen.findByRole('textbox', { name: 'Message Compose' })
  await waitFor(() => expect(box).toBeEnabled())
  return box
}

describe('SessionWorkspace', () => {
  it('composer stays enabled while Compose is working', async () => {
    current = withState({ state: 'working', activity_label: 'Reading the design' })
    const user = userEvent.setup()
    renderWorkspace()
    const box = await composer()
    expect(box).toBeEnabled()
    await user.type(box, 'One more thing')
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('message sent while working shows as queued', async () => {
    current = withState({ state: 'working' })
    const user = userEvent.setup()
    renderWorkspace()
    const box = await composer()
    await user.type(box, 'First line{Shift>}{Enter}{/Shift}second line')
    expect(box).toHaveValue('First line\nsecond line')
    expect(posts).toEqual([])
    current = withState({ state: 'working', queued: 1 }, [...base.items, queuedMessage('First line\nsecond line')])
    await user.keyboard('{Enter}')
    await waitFor(() =>
      expect(posts).toEqual([{ path: '/session/messages', body: { text: 'First line\nsecond line', attachments: [] } }]),
    )
    expect(await screen.findByText('1 queued · sends when Compose is free')).toBeInTheDocument()
    expect(within(screen.getByRole('log')).getByText('queued')).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toBeEnabled()
  })

  it('uploads attached files and sends their paths with the message', async () => {
    const uploads: number[] = []
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/documents`, async ({ request }) => {
        uploads.push(((await request.text()).match(/name="files"/g) ?? []).length)
        return HttpResponse.json({ documents: [{ path: '.clarity/attachments/brief.md', size: 5 }] })
      }),
    )
    const user = userEvent.setup()
    renderWorkspace()
    await composer()
    await user.upload(screen.getByLabelText('Choose files'), new File(['brief'], 'brief.md', { type: 'text/markdown' }))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(posts).toEqual([
        { path: '/session/messages', body: { text: '', attachments: ['.clarity/attachments/brief.md'] } },
      ]),
    )
    expect(uploads).toEqual([1])
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Attached files' })).not.toBeInTheDocument())
  })

  it('stop is shown only while working', async () => {
    current = withState({ state: 'working' })
    const user = userEvent.setup()
    const { unmount } = renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/session/stop']))
    unmount()

    current = withState({ state: 'idle' })
    renderWorkspace()
    await composer()
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument()
  })

  it('start fidelity review sends start', async () => {
    current = withState({}, [...base.items, handoff()])
    const user = userEvent.setup()
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Review?' })
    expect(within(card).getByText('invoices').tagName).toBe('STRONG')
    expect(within(card).getByText('Added a non-goal about refunds')).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Start Fidelity Review' }))
    await waitFor(() => expect(posts).toEqual([{ path: '/session/handoff/itm_h', body: { choice: 'start' } }]))
  })

  it('keep talking sends keep_talking', async () => {
    current = withState({}, [...base.items, handoff()])
    const user = userEvent.setup()
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Review?' })
    await user.click(within(card).getByRole('button', { name: 'Keep talking' }))
    await waitFor(() => expect(posts).toEqual([{ path: '/session/handoff/itm_h', body: { choice: 'keep_talking' } }]))
  })

  it('a decided handoff shows the decision and who made it', async () => {
    current = withState({}, [...base.items, handoff({ choice: 'start', by: 'Ana Demo', at })])
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Review?' })
    expect(within(card).getByText('Fidelity Review started by Ana Demo')).toBeInTheDocument()
    expect(within(card).queryByRole('button')).not.toBeInTheDocument()
  })

  it('new session asks for confirmation then archives', async () => {
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'New session' }))
    let dialog = await screen.findByRole('dialog', { name: 'Start a new session?' })
    expect(within(dialog).getByText('The current one moves to history.')).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(posts).toEqual([])

    await user.click(screen.getByRole('button', { name: 'New session' }))
    dialog = await screen.findByRole('dialog', { name: 'Start a new session?' })
    await user.click(within(dialog).getByRole('button', { name: 'Start new session' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/session/new']))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('history lists archived sessions and opens one read-only', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/sessions`, () =>
        HttpResponse.json([
          { id: 'ses_demo', status: 'active', created_at: base.session.created_at, archived_at: null, items: 4, first_message: 'Current talk' },
          ...fixtures.sessions,
        ]),
      ),
      http.get(`${DEMO_URL}/repos/:repo/sessions/:id`, () =>
        HttpResponse.json({
          ...withState({}, [...base.items, handoff()]),
          session: { ...base.session, id: 'ses_old', status: 'archived' },
        }),
      ),
    )
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'History' }))
    const sheet = await screen.findByRole('dialog', { name: 'History' })
    expect(within(sheet).queryByText('Current talk')).not.toBeInTheDocument()
    await user.click(await within(sheet).findByRole('button', { name: /An earlier idea/ }))

    const archived = await screen.findByRole('region', { name: 'Archived session' })
    expect(await within(archived).findByText('We want a billing engine for invoices.')).toBeInTheDocument()
    expect(screen.queryByRole('textbox', { name: 'Message Compose' })).not.toBeInTheDocument()
    expect(within(archived).getByRole('button', { name: 'Answer' })).toBeDisabled()
    expect(within(archived).getByText('Archived sessions are read-only.', { selector: 'span' })).toBeInTheDocument()
    const card = within(archived).getByRole('region', { name: 'Ready for Fidelity Review?' })
    expect(within(card).queryByRole('button', { name: 'Start Fidelity Review' })).not.toBeInTheDocument()

    await user.click(within(archived).getByRole('button', { name: 'Back to current session' }))
    expect(await composer()).toBeInTheDocument()
  })

  it('restore from history makes it the current session', async () => {
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'History' }))
    await user.click(await screen.findByRole('button', { name: /An earlier idea/ }))
    const archived = await screen.findByRole('region', { name: 'Archived session' })
    current = { ...current, session: { ...current.session, id: 'ses_old' } }
    await user.click(within(archived).getByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/sessions/ses_old/restore']))
    expect(await composer()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Archived session' })).not.toBeInTheDocument()
  })

  it('header shows new project vs published count', async () => {
    const { unmount } = renderWorkspace()
    const header = await screen.findByRole('region', { name: 'Session' })
    expect(within(header).getByText('New project')).toBeInTheDocument()
    expect(within(header).getByRole('listitem', { current: 'step' })).toHaveTextContent('Brainstorm')
    expect(within(header).getByText('Waiting for you')).toBeInTheDocument()
    unmount()

    current = withState({ starting_point: 'existing_project', published_documents: 3, chapter: 'fidelity_review', state: 'working' })
    renderWorkspace()
    const next = await screen.findByRole('region', { name: 'Session' })
    expect(await within(next).findByText('3 published documents')).toBeInTheDocument()
    expect(within(next).getByRole('listitem', { current: 'step' })).toHaveTextContent('Fidelity Review')
    expect(within(next).queryByText(/clarity/i)).not.toBeInTheDocument()
  })

  it('an approval card is answerable only with the approver role', async () => {
    server.use(
      http.get(`${DEMO_URL}/me`, () =>
        HttpResponse.json({ ...fixtures.me, admin: false, repos: { [REPO]: 'member' } }),
      ),
    )
    const approval: SessionItem = {
      id: 'itm_a',
      seq: 12,
      chapter: 2,
      kind: 'question',
      at,
      by: null,
      run_id: 'run_c1',
      payload: {
        question_id: 'Q-9',
        source: 'fidelity',
        select: 'single',
        prompt: 'Approve the problem statement?',
        details: [],
        options: ['Approve', 'Reject'],
        recommended: ['Approve'],
        allow_other: false,
        required: true,
        answer: null,
        obsolete: false,
        kind: 'approval',
        approver: 'Ana Demo',
      },
    }
    current = withState({}, [...base.items, approval])
    renderWorkspace()
    const cards = await screen.findAllByRole('button', { name: 'Answer' })
    await waitFor(() => expect(cards[0]).toBeEnabled())
    expect(cards[1]).toBeDisabled()
    expect(screen.getByText('Approving needs the Tech lead role on billing-engine-v2', { selector: 'span' })).toBeInTheDocument()
    expect(await composer()).toBeEnabled()
  })
})
