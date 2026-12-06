import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { beforeEach, expect, it } from 'vitest'
import type { ClarityStatus, SessionItem, SessionView } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const ROUTE = `/p/${REPO}`
const FOUNDATION = `${DEMO_URL}/repos/${REPO}/foundation`
const FOUNDATION_DOCUMENTS = `${FOUNDATION}/documents`
const BRAINSTORM = `${DEMO_URL}/repos/${REPO}/brainstorm`
const CLARITY = `${DEMO_URL}/repos/${REPO}/clarity`
const SESSION = `${DEMO_URL}/repos/${REPO}/session`
const OLD_RUN_ID = 'run_old_brainstorm'
const brainstorm = {
  id: 'run_terminal', workflow_id: 'brainstorm', status: 'completed',
  created_at: '2026-11-28T12:00:00Z', started_at: null, verdict: null,
}
const clarity = { ...brainstorm, id: 'run_app', workflow_id: 'clarity', verdict: 'PASS' }
const savedRun = {
  id: 'run_saved_brainstorm',
  workflow_id: 'brainstorm',
  status: 'completed',
  created_at: '2026-11-27T12:00:00Z',
  started_at: null,
  verdict: null,
}
const PASS = { result: 'PASS', incomplete: 0, fingerprint: 'f', run_id: 'run_v', at: '2026-11-27T10:00:00Z', current: true }
const UNMERGED = { ok: false, warnings: [], problems: [] }

function openHistory() {
  return screen.findByRole('tab', { name: 'Run history' })
}

async function selectHistoryRun(user: ReturnType<typeof userEvent.setup>, index = 0) {
  const runs = await within(await screen.findByRole('list', { name: 'Foundation runs' })).findAllByRole('button')
  await user.click(runs[index])
}

function activeBrainstorm(status: string) {
  return {
    summary: {
      exists: true,
      status: 'draft',
      revision: null,
      approved_by: null,
      approved_at: null,
      recorded: false,
      revising: false,
      items: {},
    },
    active_run: {
      id: OLD_RUN_ID,
      workflow_id: 'brainstorm',
      status,
      created_at: '2026-11-28T12:00:00Z',
    },
    turn: 1,
    accounted: false,
    then_clarity: false,
  }
}

function closing(seq: number, nextStep: 'merge' | 'fix', verdict: 'PASS' | 'FAIL'): SessionItem {
  return {
    id: `itm_close_${seq}`,
    seq,
    chapter: 2,
    kind: 'closing',
    at: '2026-12-06T10:00:00Z',
    by: null,
    run_id: `run_fr_${seq}`,
    payload: { documents: [{ path: '.clarity/goal/problem.md', change: 'added' }], verdict, next_step: nextStep },
  }
}

/** The session fixture with Fidelity Review finished: its closing cards after the brainstorm. */
function finishedSession(...cards: SessionItem[]): SessionView {
  const base = fixtures.session as SessionView
  return {
    ...base,
    items: [...base.items, ...cards],
    state: { ...base.state, chapter: 'fidelity_review', state: 'done' },
  }
}

const clarityStatus = (patch: Partial<ClarityStatus>): ClarityStatus => ({ ...structuredClone(fixtures.clarity), ...patch })

beforeEach(() => {
  server.use(
    http.get(FOUNDATION_DOCUMENTS, () => HttpResponse.json({
      working: [],
      published: [],
      published_commit: null,
    })),
    http.get(`${FOUNDATION_DOCUMENTS}/content`, ({ request }) => {
      const path = new URL(request.url).searchParams.get('path') ?? ''
      return HttpResponse.json({ path, text: `# ${path}`, size: path.length + 2 })
    }),
  )
})

it('opens Brainstorm from the dashboard and shows the session', async () => {
  server.use(http.get(FOUNDATION_DOCUMENTS, () => HttpResponse.json({
    published_commit: 'e67e159bbbca',
    published: [{ path: 'goal/rules.md', size: 16 }],
    working: [{ path: 'idea.md', size: 15 }],
  })))
  server.use(http.get(`${FOUNDATION_DOCUMENTS}/content`, ({ request }) => {
    const params = new URL(request.url).searchParams
    const text = params.get('state') === 'published' ? '# Approved rules' : '# Proposed idea'
    return HttpResponse.json({ path: params.get('path'), text, size: new TextEncoder().encode(text).length })
  }))
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.click(await screen.findByRole('link', { name: 'Brainstorm' }))
  expect(await screen.findByRole('heading', { level: 1, name: 'Brainstorm' })).toBeInTheDocument()
  expect(screen.getByRole('tab', { name: 'Run history' })).toBeInTheDocument()
  // The session: the thread with its question card, and the composer, beside the documents rail.
  const conversation = await screen.findByRole('region', { name: 'Brainstorm' })
  const thread = await within(conversation).findByRole('log', { name: 'Session thread' })
  expect(within(thread).getByText('We want a billing engine for invoices.')).toBeVisible()
  expect(within(thread).getByRole('radio', { name: /Finance/ })).toBeInTheDocument()
  const composer = within(conversation).getByRole('textbox', { name: 'Message Compose' })
  await waitFor(() => expect(composer).toBeEnabled())
  expect(within(conversation).getByRole('list', { name: 'Chapters' })).toBeVisible()
  // The old panels are gone.
  expect(screen.queryByRole('button', { name: 'Start Brainstorming' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Fidelity Foundation actions' })).not.toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Project stages' })).not.toBeInTheDocument()
  expect(screen.getByRole('main')).not.toHaveTextContent(/Clarity/)
  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await user.click(await within(rail).findByRole('button', { name: 'Toggle Working Fidelity documents' }))
  expect(within(rail).getByRole('button', { name: 'goal/rules.md' })).toBeVisible()
  expect(within(rail).getByRole('button', { name: 'idea.md' })).toBeVisible()
  await user.click(within(rail).getByRole('button', { name: 'goal/rules.md' }))
  expect(await screen.findByRole('heading', { name: 'Approved rules' })).toBeVisible()
})

it('merge is offered from the closing card', async () => {
  let status = clarityStatus({ started: true, verdict: PASS, build: UNMERGED })
  let merges = 0
  server.use(
    http.get(SESSION, () => HttpResponse.json(finishedSession(closing(5, 'merge', 'PASS')))),
    http.get(CLARITY, () => HttpResponse.json(status)),
    http.post(`${CLARITY}/merge`, () => {
      merges += 1
      status = { ...status, build: { ok: true, warnings: [], problems: [] } }
      return HttpResponse.json({ merged: true })
    }),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  const card = await screen.findByRole('region', { name: 'Fidelity Review finished' })
  expect(within(card).getByText('Next step: merge the documents.')).toBeVisible()
  expect(within(card).queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument()
  const merge = within(card).getByRole('button', { name: 'Merge' })
  await waitFor(() => expect(merge).toBeEnabled())
  await user.click(merge)
  await waitFor(() => expect(merges).toBe(1))
  expect(await within(card).findByText('Merged')).toBeVisible()
  expect(within(card).getByRole('button', { name: 'Merge' })).toBeDisabled()
})

it('shows why a merge is still pending on the closing card', async () => {
  server.use(
    http.get(SESSION, () => HttpResponse.json(finishedSession(closing(5, 'merge', 'PASS')))),
    http.get(CLARITY, () => HttpResponse.json(clarityStatus({ started: true, verdict: PASS, build: UNMERGED }))),
    http.post(`${CLARITY}/merge`, () => HttpResponse.json(
      { detail: 'The merge is still pending', merged: false, pending_reason: 'uncommitted changes under .clarity/' },
      { status: 409 },
    )),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  const card = await screen.findByRole('region', { name: 'Fidelity Review finished' })
  const merge = within(card).getByRole('button', { name: 'Merge' })
  await waitFor(() => expect(merge).toBeEnabled())
  await user.click(merge)
  expect(await within(card).findByText(/Merge pending: uncommitted changes under \.clarity\//)).toBeVisible()
})

it('a closing card that asks for fixes offers Validate', async () => {
  let validations = 0
  server.use(
    http.get(SESSION, () => HttpResponse.json(finishedSession(closing(5, 'fix', 'FAIL')))),
    http.get(CLARITY, () => HttpResponse.json(clarityStatus({ started: true, verdict: { ...PASS, result: 'FAIL', incomplete: 1 } }))),
    http.post(`${CLARITY}/validate`, () => {
      validations += 1
      return HttpResponse.json({ ...fixtures.runGate, run_id: 'run_validate', warnings: [] }, { status: 202 })
    }),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  const card = await screen.findByRole('region', { name: 'Fidelity Review finished' })
  expect(within(card).queryByRole('button', { name: 'Merge' })).not.toBeInTheDocument()
  const validate = within(card).getByRole('button', { name: 'Validate' })
  await waitFor(() => expect(validate).toBeEnabled())
  await user.click(validate)
  await waitFor(() => expect(validations).toBe(1))
})

it('only the latest closing card offers the next step', async () => {
  server.use(
    http.get(SESSION, () => HttpResponse.json(finishedSession(closing(5, 'fix', 'FAIL'), closing(6, 'merge', 'PASS')))),
    http.get(CLARITY, () => HttpResponse.json(clarityStatus({ started: true, verdict: PASS, build: UNMERGED }))),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  await waitFor(() => expect(screen.getAllByRole('region', { name: 'Fidelity Review finished' })).toHaveLength(2))
  const [older, latest] = screen.getAllByRole('region', { name: 'Fidelity Review finished' })
  expect(within(older).queryByRole('button', { name: 'Validate' })).not.toBeInTheDocument()
  expect(within(latest).getByRole('button', { name: 'Merge' })).toBeInTheDocument()
})

it('opens a document from the closing card in the documents rail', async () => {
  server.use(
    http.get(SESSION, () => HttpResponse.json(finishedSession(closing(5, 'merge', 'PASS')))),
    http.get(FOUNDATION_DOCUMENTS, () => HttpResponse.json({
      published_commit: null,
      published: [],
      working: [{ path: 'goal/problem.md', size: 20 }],
    })),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  const card = await screen.findByRole('region', { name: 'Fidelity Review finished' })
  await user.click(within(card).getByRole('button', { name: '.clarity/goal/problem.md' }))
  expect(await screen.findByRole('dialog', { name: 'goal/problem.md' })).toBeVisible()
})

it('loads the selected conversation or clarity details and handles missing artifacts', async () => {
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [clarity, brainstorm], has_more: false })),
    http.get(`${FOUNDATION}/runs/${brainstorm.id}`, () => HttpResponse.json({
      ...brainstorm, verdict: null, steps: [], messages: [{ turn: 1, from: 'person', text: 'CLI design decision' }],
    })),
    http.get(`${FOUNDATION}/runs/${clarity.id}`, () => HttpResponse.json({
      ...clarity, verdict: 'PASS', steps: [], messages: [],
    })),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('No Fidelity documents yet.')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'Run history' }))
  await user.click(await screen.findByRole('button', { name: /Brainstorm/ }))
  expect(await screen.findByText('CLI design decision')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Fidelity Foundation.*PASS/ }))
  const panel = screen.getByRole('tabpanel', { name: 'Run history' })
  expect(await within(panel).findByText('Verdict: PASS')).toBeVisible()
  expect(within(panel).getByText('No saved steps for this run.')).toBeVisible()
})


it('restores the exact selected brainstorm and displays its linked conversation lineage', async () => {
  const restoreBodies: unknown[] = []
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({
      runs: [{ ...savedRun, id: 'run_other_brainstorm' }, savedRun],
      has_more: false,
    })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun,
      restored_from_run_id: 'run_parent',
      steps: [],
      messages: [
        { turn: 1, from: 'person', text: 'Original branch message' },
        { turn: 2, from: 'person', text: 'Selected branch continuation' },
      ],
    })),
    http.post(`${BRAINSTORM}/restore`, async ({ request }) => {
      restoreBodies.push(await request.json())
      return HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user, 1)
  expect(await screen.findByText('Restored from run_parent')).toBeVisible()
  expect(await screen.findByText('Original branch message')).toBeVisible()
  expect(await screen.findByText('Selected branch continuation')).toBeVisible()

  await user.click(screen.getByRole('button', { name: 'Restore this brainstorm' }))
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Restore this brainstorm?' })).toBeVisible())
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))
  await waitFor(() => expect(restoreBodies).toEqual([{ run_id: savedRun.id }]))
})

it('does not call abort or restore when restore confirmation is canceled', async () => {
  let abortCalls = 0
  let restoreCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('running'))),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return HttpResponse.json({})
    }),
    http.post(`${BRAINSTORM}/restore`, () => {
      restoreCalls += 1
      return HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  const dialog = await screen.findByRole('dialog', { name: 'Restore this brainstorm?' })
  expect(dialog).toHaveTextContent('The current session will be saved to history')
  expect(dialog).toHaveTextContent('the selected conversation will become active')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(abortCalls).toBe(0)
  expect(restoreCalls).toBe(0)
})

it('aborts even a failed current run and waits for it to become terminal before restoring', async () => {
  const restoreBodies: unknown[] = []
  let abortCalls = 0
  let runReads = 0
  const observedStatuses: string[] = []
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('failed'))),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return HttpResponse.json({ id: OLD_RUN_ID, status: 'running' })
    }),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => {
      const status = ++runReads < 3 ? 'running' : 'aborted'
      observedStatuses.push(status)
      return HttpResponse.json({ id: OLD_RUN_ID, status })
    }),
    http.post(`${BRAINSTORM}/restore`, async ({ request }) => {
      expect(observedStatuses.at(-1)).toBe('aborted')
      restoreBodies.push(await request.json())
      return HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))

  await act(async () => {
    await expect.poll(() => restoreBodies, { timeout: 15_000 }).toEqual([{ run_id: savedRun.id }])
  })
  expect(abortCalls).toBe(1)
  expect(observedStatuses).toContain('running')
  expect(observedStatuses.at(-1)).toBe('aborted')
}, 20_000)

it('restores the selected run when abort leaves the current run failed', async () => {
  const restoreBodies: unknown[] = []
  let abortCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('failed'))),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return HttpResponse.json({ id: OLD_RUN_ID, status: 'failed' })
    }),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => HttpResponse.json({ id: OLD_RUN_ID, status: 'failed' })),
    http.post(`${BRAINSTORM}/restore`, async ({ request }) => {
      restoreBodies.push(await request.json())
      return HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  const dialog = await screen.findByRole('dialog', { name: 'Restore this brainstorm?' })
  await user.click(within(dialog).getByRole('button', { name: 'Restore selected run' }))

  await waitFor(() => expect(restoreBodies).toEqual([{ run_id: savedRun.id }]), { timeout: 2_000 })
  expect(abortCalls).toBe(1)
}, 4_000)

it('shows restore warnings for legacy snapshots returned by the server', async () => {
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.post(`${BRAINSTORM}/restore`, () => HttpResponse.json({
      run_id: 'run_restored',
      status: 'running',
      warnings: ['Legacy snapshot: the saved draft could not be restored.'],
    }, { status: 202 })),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))

  expect(await screen.findByText('Legacy snapshot: the saved draft could not be restored.')).toBeVisible()
})

it('retains the current conversation and allows retry after a restore error', async () => {
  let restoreCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('completed'))),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => HttpResponse.json({
      id: OLD_RUN_ID, status: 'completed',
    })),
    http.post(`${BRAINSTORM}/restore`, () => {
      restoreCalls += 1
      return restoreCalls === 1
        ? HttpResponse.json({ detail: 'restore failed' }, { status: 500 })
        : HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('restore failed')
  expect(screen.getByRole('button', { name: 'Restore selected run' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))
  await waitFor(() => expect(restoreCalls).toBe(2))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

  await user.click(screen.getByRole('tab', { name: 'Session' }))
  expect(await screen.findByText('We want a billing engine for invoices.')).toBeVisible()
})

it('does not abort the current run again when retrying after restore fails post-abort', async () => {
  let abortCalls = 0
  let restoreCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun, steps: [], messages: [],
    })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('running'))),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => HttpResponse.json({
      id: OLD_RUN_ID,
      status: abortCalls > 0 ? 'aborted' : 'running',
    })),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return HttpResponse.json({ id: OLD_RUN_ID, status: 'aborted' })
    }),
    http.post(`${BRAINSTORM}/restore`, () => {
      restoreCalls += 1
      return restoreCalls === 1
        ? HttpResponse.json({ detail: 'restore failed' }, { status: 500 })
        : HttpResponse.json({ run_id: 'run_restored', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await user.click(await openHistory())
  await selectHistoryRun(user)
  await user.click(await screen.findByRole('button', { name: 'Restore this brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))

  expect(await screen.findByRole('alert')).toHaveTextContent('restore failed')
  await user.click(screen.getByRole('button', { name: 'Restore selected run' }))
  await waitFor(() => expect(restoreCalls).toBe(2))
  expect(abortCalls).toBe(1)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
