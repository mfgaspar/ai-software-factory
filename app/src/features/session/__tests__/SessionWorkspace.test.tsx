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
    http.post(`${DEMO_URL}/repos/:repo/session/messages/:id/send`, record('item')),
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
    expect(screen.queryByRole('button', { name: 'Send now' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('log')).getByText('queued')).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toBeEnabled()
  })

  it('Send is a spinner from the message until the reply, and the paper plane again after', async () => {
    const sent = { ...queuedMessage('Hello'), payload: { text: 'Hello', attachments: [], delivery: 'sent' as const } }
    current = withState({ state: 'working' }, [...base.items, sent])
    renderWorkspace()
    await composer()
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toHaveAttribute('aria-busy', 'true')
    expect(send.querySelector('svg')).toBeNull()
  })

  it('Send shows the paper plane while Compose waits for the person', async () => {
    current = withState({ state: 'waiting_for_you' })
    renderWorkspace()
    await composer()
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).not.toHaveAttribute('aria-busy')
    expect(send.querySelector('svg')).not.toBeNull()
  })

  it('shows the message in the thread before the server answers, and the box is empty', async () => {
    let answer: () => void = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/session/messages`, async () => {
        await held
        return HttpResponse.json({ item: queuedMessage('Hello there') })
      }),
    )
    const user = userEvent.setup()
    renderWorkspace()
    const box = await composer()
    await user.type(box, 'Hello there')
    await user.keyboard('{Enter}')
    expect(await within(screen.getByRole('log')).findByText('Hello there')).toBeInTheDocument()
    expect(box).toHaveValue('')
    answer()
    await waitFor(() => expect(within(screen.getByRole('log')).getAllByText('Hello there')).toHaveLength(1))
  })

  it('takes the message back out of the thread and keeps the draft when sending fails', async () => {
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/session/messages`, () => HttpResponse.json({ detail: 'nope' }, { status: 500 })),
    )
    const user = userEvent.setup()
    renderWorkspace()
    const box = await composer()
    await user.type(box, 'Will fail')
    await user.keyboard('{Enter}')
    await waitFor(() => expect(box).toHaveValue('Will fail'))
    expect(within(screen.getByRole('log')).queryByText('Will fail')).not.toBeInTheDocument()
  })

  it('uploads attached files and sends their paths with the message', async () => {
    const uploads: number[] = []
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/documents`, async ({ request }) => {
        uploads.push(((await request.text()).match(/name="files"/g) ?? []).length)
        return HttpResponse.json({ documents: [{ path: '.consolidation/attachments/brief.md', size: 5 }] })
      }),
    )
    const user = userEvent.setup()
    renderWorkspace()
    await composer()
    await user.upload(screen.getByLabelText('Choose files'), new File(['brief'], 'brief.md', { type: 'text/markdown' }))
    await user.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() =>
      expect(posts).toEqual([
        { path: '/session/messages', body: { text: '', attachments: ['.consolidation/attachments/brief.md'] } },
      ]),
    )
    expect(uploads).toEqual([1])
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Attached files' })).not.toBeInTheDocument())
  })

  it('a held queue says so and send now delivers it', async () => {
    current = withState({ state: 'idle', queued: 1 }, [...base.items, queuedMessage('held note')])
    const user = userEvent.setup()
    renderWorkspace()
    await composer()
    expect(screen.getByText('1 queued · held — Send now to deliver')).toBeInTheDocument()
    expect(screen.queryByText('1 queued · sends when Compose is free')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Send now' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/session/messages/itm_q/send']))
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

  it('start fidelity consolidation sends start', async () => {
    current = withState({}, [...base.items, handoff()])
    const user = userEvent.setup()
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Consolidation?' })
    expect(within(card).getByText('invoices').tagName).toBe('STRONG')
    expect(within(card).getByText('Added a non-goal about refunds')).toBeInTheDocument()
    await user.click(within(card).getByRole('button', { name: 'Start Fidelity Consolidation' }))
    await waitFor(() => expect(posts).toEqual([{ path: '/session/handoff/itm_h', body: { choice: 'start' } }]))
  })

  it('keep talking sends keep_talking', async () => {
    current = withState({}, [...base.items, handoff()])
    const user = userEvent.setup()
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Consolidation?' })
    await user.click(within(card).getByRole('button', { name: 'Keep talking' }))
    await waitFor(() => expect(posts).toEqual([{ path: '/session/handoff/itm_h', body: { choice: 'keep_talking' } }]))
  })

  it('a decided handoff shows the decision and who made it', async () => {
    current = withState({}, [...base.items, handoff({ choice: 'start', by: 'Ana Demo', at })])
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Consolidation?' })
    expect(within(card).getByText('Fidelity Consolidation started by Ana Demo')).toBeInTheDocument()
    expect(within(card).queryByRole('button')).not.toBeInTheDocument()
  })

  it('a decision with no name says someone made it', async () => {
    current = withState({}, [...base.items, handoff({ choice: 'keep_talking', by: null, at })])
    renderWorkspace()
    const card = await screen.findByRole('region', { name: 'Ready for Fidelity Consolidation?' })
    expect(within(card).getByText('Someone chose to keep talking')).toBeInTheDocument()
  })

  it('new session asks for confirmation then archives', async () => {
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'New session' }))
    let dialog = await screen.findByRole('dialog', { name: 'Start a new session?' })
    // the brainstorming waits for an answer: New session ends it, and says so
    expect(
      within(dialog).getByText(
        'The current one moves to history. The brainstorming in progress is ended there, and its unapproved design summary set aside.',
      ),
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(posts).toEqual([])

    const log = screen.getByRole('log')
    expect(within(log).getByText('We want a billing engine for invoices.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'New session' }))
    dialog = await screen.findByRole('dialog', { name: 'Start a new session?' })
    current = { ...withState({ chapter: null, state: 'idle' }, []), session: { ...base.session, id: 'ses_new', version: 0 } }
    await user.click(within(dialog).getByRole('button', { name: 'Start new session' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/session/new']))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await waitFor(() =>
      expect(within(screen.getByRole('log')).queryByText('We want a billing engine for invoices.')).not.toBeInTheDocument(),
    )
    expect(within(screen.getByRole('region', { name: 'Session' })).getByText('Idle')).toBeInTheDocument()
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
          ...withState({}, [
            ...base.items,
            handoff(),
            queuedMessage('left in the queue'),
            {
              id: 'itm_f', seq: 12, chapter: 2, kind: 'run_status', at, by: null, run_id: 'run_c1',
              payload: { state: 'failed', error: 'engine crashed', retry: true },
            },
          ]),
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
    const card = within(archived).getByRole('region', { name: 'Ready for Fidelity Consolidation?' })
    expect(within(card).queryByRole('button', { name: 'Start Fidelity Consolidation' })).not.toBeInTheDocument()
    expect(within(archived).getByText('left in the queue')).toBeInTheDocument()
    expect(within(archived).getByText('engine crashed')).toBeInTheDocument()
    expect(within(archived).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(within(archived).queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument()
    const header = screen.getByRole('region', { name: 'Session' })
    expect(within(header).getByText('Viewing a past session')).toBeInTheDocument()
    expect(within(header).queryByText('Waiting for you')).not.toBeInTheDocument()
    expect(within(header).queryByRole('button', { name: 'New session' })).not.toBeInTheDocument()

    await user.click(within(archived).getByRole('button', { name: 'Back to current session' }))
    expect(await composer()).toBeInTheDocument()
  })

  it('restore from history makes it the current session', async () => {
    const user = userEvent.setup()
    renderWorkspace()
    await user.click(await screen.findByRole('button', { name: 'History' }))
    await user.click(await screen.findByRole('button', { name: /An earlier idea/ }))
    const archived = await screen.findByRole('region', { name: 'Archived session' })
    const restoredReply: SessionItem = {
      id: 'itm_r', seq: 1, chapter: 1, kind: 'reply', at, by: null, run_id: null,
      payload: { text: 'Back where we left off' },
    }
    current = { ...withState({}, [restoredReply]), session: { ...base.session, id: 'ses_old' } }
    await user.click(within(archived).getByRole('button', { name: 'Restore' }))
    const dialog = await screen.findByRole('dialog', { name: 'Restore this session?' })
    expect(within(dialog).getByText(/The brainstorming in progress is ended there/)).toBeInTheDocument()
    expect(posts).toEqual([])
    await user.click(within(dialog).getByRole('button', { name: 'Restore session' }))
    await waitFor(() => expect(posts.map((p) => p.path)).toEqual(['/sessions/ses_old/restore']))
    expect(await composer()).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Archived session' })).not.toBeInTheDocument()
    const log = screen.getByRole('log')
    expect(await within(log).findByText('Back where we left off')).toBeInTheDocument()
    expect(within(log).queryByText('We want a billing engine for invoices.')).not.toBeInTheDocument()
  })

  it('says so when live updates stop on a refusal', async () => {
    server.use(http.get(`${DEMO_URL}/repos/:repo/session/stream`, () => HttpResponse.json({ detail: 'Sign in again' }, { status: 401 })))
    renderWorkspace()
    expect(await screen.findByText(/Live updates stopped: Sign in again/)).toBeInTheDocument()
  })

  it('header shows new project vs published count', async () => {
    const { unmount } = renderWorkspace()
    const header = await screen.findByRole('region', { name: 'Session' })
    expect(within(header).getByText('New project')).toBeInTheDocument()
    expect(within(header).getByRole('listitem', { current: 'step' })).toHaveTextContent('Brainstorming')
    expect(within(header).getByText('Waiting for you')).toBeInTheDocument()
    unmount()

    current = withState({ starting_point: 'existing_project', published_documents: 3, chapter: 'fidelity_consolidation', state: 'working' })
    renderWorkspace()
    const next = await screen.findByRole('region', { name: 'Session' })
    expect(await within(next).findByText('3 published documents')).toBeInTheDocument()
    expect(within(next).getByRole('listitem', { current: 'step' })).toHaveTextContent('Fidelity Consolidation')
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

  describe('documents Fidelity Consolidation reports', () => {
    /** A stream the test writes events into, as the server would. */
    function pushableStream() {
      const encoder = new TextEncoder()
      let controller!: ReadableStreamDefaultController<Uint8Array>
      const body = new ReadableStream<Uint8Array>({ start: (c) => { controller = c } })
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/session/stream`, () =>
          new HttpResponse(body, { headers: { 'Content-Type': 'text/event-stream' } }),
        ),
      )
      return (state: Partial<HeaderState>) =>
        controller.enqueue(encoder.encode(`event: state_changed\ndata: ${JSON.stringify({ state: { ...current.state, ...state } })}\n\n`))
    }

    it('an added document appears in the rail with its badge', async () => {
      let index = { working: [] as { path: string; size: number }[], published: [], published_commit: null }
      let reads = 0
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents`, () => {
          reads += 1
          return HttpResponse.json(index)
        }),
      )
      const push = pushableStream()
      renderWorkspace()
      const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
      expect(await within(rail).findByText('No Fidelity documents yet.')).toBeInTheDocument()
      await waitFor(() => expect(reads).toBe(1))

      index = { ...index, working: [{ path: 'goal/problem.md', size: 20 }] }
      push({ chapter: 'fidelity_consolidation', state: 'working', documents: [{ path: '.consolidation/goal/problem.md', state: 'added' }] })
      const row = await within(rail).findByRole('button', { name: 'goal/problem.md' })
      expect(within(row).getByText('Added')).toBeInTheDocument()
      expect(reads).toBe(2)
    })

    it('an open document reloads when Fidelity Consolidation finishes changing it', async () => {
      let text = '# Draft one'
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents`, () =>
          HttpResponse.json({ working: [{ path: 'goal/problem.md', size: 20 }], published: [], published_commit: null }),
        ),
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents/content`, ({ request }) => {
          const params = new URL(request.url).searchParams
          if (params.get('state') === 'published') return HttpResponse.json({ detail: 'not published' }, { status: 404 })
          return HttpResponse.json({ path: params.get('path'), text, size: text.length })
        }),
      )
      current = withState({ chapter: 'fidelity_consolidation', state: 'working', documents: [{ path: '.consolidation/goal/problem.md', state: 'updating' }] })
      const push = pushableStream()
      const user = userEvent.setup()
      renderWorkspace()
      const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
      await user.click(await within(rail).findByRole('button', { name: 'goal/problem.md' }))
      const sheet = await screen.findByRole('dialog', { name: 'goal/problem.md' })
      expect(await within(sheet).findByRole('heading', { name: 'Draft one' })).toBeInTheDocument()

      text = '# Draft two'
      push({ documents: [{ path: '.consolidation/goal/problem.md', state: 'added' }] })
      expect(await within(sheet).findByText(/Draft two/)).toBeInTheDocument()
      expect(within(sheet).queryByText(/Draft one/)).not.toBeInTheDocument()
    })

    it('nothing reloads while the documents stay the same', async () => {
      let reads = 0
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents`, () => {
          reads += 1
          return HttpResponse.json({ working: [], published: [], published_commit: null })
        }),
      )
      current = withState({ documents: [{ path: '.consolidation/goal/problem.md', state: 'updating' }] })
      const push = pushableStream()
      renderWorkspace()
      await screen.findByRole('region', { name: 'Fidelity documents' })
      await waitFor(() => expect(reads).toBe(1))
      push({ state: 'working', activity_label: 'Checking conflicts' })
      expect(await screen.findByText('Working on it ...')).toBeInTheDocument()
      expect(reads).toBe(1)
    })
  })

  describe('Validate when the verdict is not a current PASS', () => {
    const PASS = { result: 'PASS', incomplete: 0, fingerprint: 'f', run_id: 'run_v', at: '2026-11-27T10:00:00Z', current: true }
    const closing: SessionItem = {
      id: 'itm_close',
      seq: 12,
      chapter: 2,
      kind: 'closing',
      at,
      by: null,
      run_id: 'run_fr',
      payload: { documents: [], verdict: 'PASS', next_step: 'merge' },
    }

    function serveFidelity(verdict: typeof PASS | { result: string; incomplete: number; current: boolean }) {
      let validations = 0
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/consolidation`, () =>
          HttpResponse.json({ ...fixtures.consolidation, started: true, verdict, build: { ok: false, warnings: [], problems: [] } }),
        ),
        http.post(`${DEMO_URL}/repos/:repo/consolidation/validate`, () => {
          validations += 1
          return HttpResponse.json({ ...fixtures.runGate, run_id: 'run_validate', warnings: [] }, { status: 202 })
        }),
      )
      return () => validations
    }

    it('a stale PASS offers Validate on the closing card', async () => {
      const validations = serveFidelity({ ...PASS, current: false })
      current = withState({ chapter: 'fidelity_consolidation', state: 'done' }, [...base.items, closing])
      const user = userEvent.setup()
      renderWorkspace()
      const card = await screen.findByRole('region', { name: 'Fidelity Consolidation finished' })
      const validate = await within(card).findByRole('button', { name: 'Validate' })
      expect(within(card).getByRole('button', { name: 'Merge' })).toBeDisabled()
      await waitFor(() => expect(validate).toBeEnabled())
      // the card offers it, so the header does not repeat it
      expect(within(screen.getByRole('region', { name: 'Session' })).queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument()
      await user.click(validate)
      await waitFor(() => expect(validations()).toBe(1))
    })

    it('once merged, the closing card opens the published document', async () => {
      const asked: string[] = []
      server.use(
        http.get(`${DEMO_URL}/repos/:repo/consolidation`, () =>
          HttpResponse.json({ ...fixtures.consolidation, started: true, verdict: PASS, build: { ok: true, warnings: [], problems: [] } }),
        ),
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents`, () =>
          HttpResponse.json({ working: [], published: [{ path: 'goal/problem.md', size: 9 }], published_commit: 'abc' }),
        ),
        http.get(`${DEMO_URL}/repos/:repo/foundation/documents/content`, ({ request }) => {
          const params = new URL(request.url).searchParams
          asked.push(String(params.get('state')))
          return HttpResponse.json({ path: params.get('path'), text: '# Problem', size: 9 })
        }),
      )
      const done = { ...closing, payload: { ...closing.payload, documents: [{ path: '.consolidation/goal/problem.md', change: 'added' as const }] } }
      current = withState({ chapter: 'fidelity_consolidation', state: 'done' }, [...base.items, done])
      const user = userEvent.setup()
      renderWorkspace()
      const card = await screen.findByRole('region', { name: 'Fidelity Consolidation finished' })
      await within(card).findByText('Merged')
      await user.click(within(card).getByRole('button', { name: '.consolidation/goal/problem.md' }))
      await waitFor(() => expect(asked).toContain('published'))
      expect(asked).not.toContain('working')
    })

    it('a current PASS on the closing card offers only Merge', async () => {
      serveFidelity(PASS)
      current = withState({ chapter: 'fidelity_consolidation', state: 'done' }, [...base.items, closing])
      renderWorkspace()
      const card = await screen.findByRole('region', { name: 'Fidelity Consolidation finished' })
      await waitFor(() => expect(within(card).getByRole('button', { name: 'Merge' })).toBeEnabled())
      expect(within(card).queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument()
      expect(within(screen.getByRole('region', { name: 'Session' })).queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument()
    })

    it('with no closing card, a verdict that does not pass offers Validate in the header', async () => {
      const validations = serveFidelity({ ...PASS, result: 'FAIL', incomplete: 2 })
      const user = userEvent.setup()
      renderWorkspace()
      const header = await screen.findByRole('region', { name: 'Session' })
      const validate = await within(header).findByRole('button', { name: 'Validate' })
      await waitFor(() => expect(validate).toBeEnabled())
      await user.click(validate)
      await waitFor(() => expect(validations()).toBe(1))
    })
  })
})

