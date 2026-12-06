import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { beforeEach, expect, it } from 'vitest'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const ROUTE = `/p/${REPO}`
const FOUNDATION = `${DEMO_URL}/repos/${REPO}/foundation`
const FOUNDATION_DOCUMENTS = `${FOUNDATION}/documents`
const BRAINSTORM = `${DEMO_URL}/repos/${REPO}/brainstorm`
const OLD_RUN_ID = 'run_old_brainstorm'
const brainstorm = {
  id: 'run_terminal', workflow_id: 'brainstorm', status: 'completed',
  created_at: '2026-11-28T12:00:00Z', started_at: null, verdict: null,
}
const clarity = { ...brainstorm, id: 'run_app', workflow_id: 'clarity', verdict: 'PASS' }
const oldConversation = [{ turn: 1, from: 'person', text: 'Keep the existing conversation' }]
const savedRun = {
  id: 'run_saved_brainstorm',
  workflow_id: 'brainstorm',
  status: 'completed',
  created_at: '2026-11-27T12:00:00Z',
  started_at: null,
  verdict: null,
}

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

function approvedBrainstorm() {
  const completed = activeBrainstorm('completed')
  return {
    ...completed,
    summary: { ...completed.summary, status: 'approved' },
  }
}

function freshStartedRun(id: string) {
  return {
    id,
    run_id: id,
    workflow_id: 'brainstorm',
    workflow_version: '1',
    status: 'running',
    repo: REPO,
    feature: null,
    current_step_id: null,
    parent_run_id: null,
    engine: null,
    paused_by: null,
    created_at: '2026-12-05T12:00:00Z',
    started_at: '2026-12-05T12:00:00Z',
    ended_at: null,
    error: null,
    warnings: [],
  }
}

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

it('opens Brainstorm from the dashboard and shows Fidelity documents together without separate status tabs', async () => {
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
  expect(screen.getByRole('tab', { name: 'Fidelity Foundation' })).toBeInTheDocument()
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  expect(within(stages).getByText('Brainstorm')).toBeVisible()
  expect(within(stages).getByText('Fidelity Review')).toBeVisible()
  expect(screen.getAllByRole('region', { name: 'Fidelity Foundation' })).toHaveLength(1)
  // It opens on the brainstorm and review side by side.
  expect(screen.getByRole('region', { name: 'Brainstorm' })).toBeInTheDocument()
  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await user.click(await within(rail).findByRole('button', { name: 'Toggle Working Fidelity documents' }))
  const published = within(rail).getByRole('button', { name: 'goal/rules.md' })
  const working = within(rail).getByRole('button', { name: 'idea.md' })
  expect(published).toBeVisible()
  expect(working).toBeVisible()
  expect(within(published).getByText('Published')).toBeVisible()
  expect(within(working).getByText('Working')).toBeVisible()
  expect(screen.queryByRole('tab', { name: 'Published' })).not.toBeInTheDocument()
  expect(screen.queryByRole('tab', { name: 'Working' })).not.toBeInTheDocument()
  await user.click(within(rail).getByRole('button', { name: 'goal/rules.md' }))
  expect(await screen.findByRole('heading', { name: 'Approved rules' })).toBeVisible()
})

it('keeps_stage_labels_visible_while_status_queries_are_pending', async () => {
  server.use(
    http.get(BRAINSTORM, async () => {
      await delay(1000)
      return HttpResponse.json(activeBrainstorm('running'))
    }),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, async () => {
      await delay(1000)
      return HttpResponse.json({ ...fixtures.clarity, started: false, active_run: null })
    }),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  expect(within(stages).getByText('Brainstorm')).toBeVisible()
  expect(within(stages).getByText('Fidelity Review')).toBeVisible()
  expect(stages.querySelector('[aria-current="step"]')).toBeNull()
  expect(within(stages).queryByRole('button')).not.toBeInTheDocument()
  await screen.findByText('Starts after approving the design summary.')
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

it('starts a brainstorm that runs Clarity once the summary is approved', async () => {
  const bodies: unknown[] = []
  server.use(
    http.post(`${DEMO_URL}/repos/${REPO}/brainstorm`, async ({ request }) => {
      bodies.push(await request.json())
      return HttpResponse.json({ run_id: 'run_new', status: 'running', warnings: [] }, { status: 202 })
    }),
  )
  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByRole('tab', { name: 'Fidelity Foundation' })).toBeVisible()
  expect(screen.queryByRole('switch', { name: /Clarity/ })).not.toBeInTheDocument()
  const panel = screen.getByRole('region', { name: 'Brainstorm' })
  await user.type(within(panel).getByRole('textbox', { name: /Opening message/ }), 'Add invoicing')
  await user.click(within(panel).getByRole('button', { name: 'Start Brainstorming' }))
  await expect.poll(() => bodies).toHaveLength(1)
  expect(bodies[0]).toMatchObject({ message: 'Add invoicing', then_clarity: true })
})

it('prominently_announces_fidelity_foundation_work', async () => {
  server.use(http.get(BRAINSTORM, () => HttpResponse.json(approvedBrainstorm())))
  server.use(http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json({
    ...fixtures.clarity,
    started: true,
    active_run: {
      ...fixtures.runGate,
      id: 'run_clarity',
      workflow_id: 'clarity',
      status: 'running',
      current_step_id: 'draft-documents',
    },
  })))
  renderApp(null, { route: `${ROUTE}/foundation` })
  const banner = await screen.findByRole('region', { name: 'Fidelity Foundation' })
  const stages = within(banner).getByRole('list', { name: 'Project stages' })
  await within(stages).findByText('Complete')
  expect(within(stages).getByText('Fidelity Review').closest('li')).toHaveAttribute('aria-current', 'step')
  expect(await within(banner).findByText('Drafting project documents')).toBeVisible()
  expect(banner.querySelector('.animate-spin')).toBeInTheDocument()
  const user = userEvent.setup()
  const actions = screen.getByRole('button', { name: 'Fidelity Foundation actions' })
  expect(actions).toHaveAttribute('aria-expanded', 'false')
  await user.click(actions)
  const header = screen.getByRole('heading', { level: 1, name: 'Brainstorm' }).closest('header')
  expect(header).not.toBeNull()
  expect(header).toContainElement(banner)
  expect(screen.getAllByRole('region', { name: 'Fidelity Foundation' })).toHaveLength(1)
  expect(screen.getByText((_, element) =>
    element?.tagName === 'P' && element.textContent?.includes('run_clarity') && element.textContent.includes('Fidelity'),
  )).toBeVisible()
})

it('keeps_phase_visible_while_waiting_for_answers', async () => {
  server.use(http.get(BRAINSTORM, () => HttpResponse.json(approvedBrainstorm())))
  server.use(http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json({
    ...fixtures.clarity,
    started: true,
    active_run: {
      ...fixtures.runGate,
      id: 'run_clarity',
      workflow_id: 'clarity',
      status: 'paused',
      current_step_id: 'questions',
    },
  })))
  renderApp(null, { route: `${ROUTE}/foundation` })
  const banner = await screen.findByRole('region', { name: 'Fidelity Foundation' })
  const stages = within(banner).getByRole('list', { name: 'Project stages' })
  await within(stages).findByText('Complete')
  expect(within(stages).getByText('Fidelity Review').closest('li')).toHaveAttribute('aria-current', 'step')
  expect(await within(banner).findByText('Your input is needed')).toBeVisible()
  expect(within(banner).getByText(/answer the grouped questions/i)).toBeVisible()
  expect(banner.querySelector('.animate-spin')).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1, name: 'Brainstorm' }).closest('header')).toContainElement(banner)
})

it('hides_completed_brainstorm_transcript_but_keeps_fidelity_questions', async () => {
  const question = {
    id: 'Q-009',
    kind: 'review',
    document: 'product/prd.md',
    question: 'Confirm the reviewed requirements?',
    details: [],
    options: ['Confirm', 'Revise'],
    recommended: 'Confirm',
    free_text: false,
    approver: null,
    answer: null,
  }
  server.use(
    http.get(BRAINSTORM, () => HttpResponse.json(approvedBrainstorm())),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json({
      ...fixtures.clarity,
      started: true,
      questions: { pending: 1, holding: 0, ids: ['Q-009'] },
      active_run: {
        ...fixtures.runGate,
        id: 'run_clarity_questions',
        workflow_id: 'clarity',
        status: 'paused',
        current_step_id: 'questions',
      },
    })),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity/questions`, () => HttpResponse.json([question])),
    http.get(`${FOUNDATION}/runs`, () => HttpResponse.json({ runs: [savedRun], has_more: false })),
    http.get(`${FOUNDATION}/runs/${savedRun.id}`, () => HttpResponse.json({
      ...savedRun,
      steps: [],
      messages: oldConversation,
    })),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  await screen.findByText('Complete')
  expect(screen.queryByText('Keep the existing conversation')).not.toBeInTheDocument()
  expect(await screen.findByRole('heading', { name: 'Questions (1)' })).toBeVisible()
  expect(screen.getByRole('group', { name: 'Question Q-009' })).toBeVisible()

  await user.click(screen.getByRole('tab', { name: 'Run history' }))
  await user.click(await screen.findByRole('button', { name: /Brainstorm/ }))
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
})

it.each(['failed', 'aborted'])('keeps_preapproval_transcript_for_%s_brainstorm', async (runStatus) => {
  server.use(
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm(runStatus))),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
})

it('keeps_fidelity_review_visible_when_no_run_is_active', async () => {
  const reads = { brainstorm: 0, clarity: 0 }
  const completedBrainstorm = approvedBrainstorm()
  const idle = {
    ...completedBrainstorm,
    active_run: null,
  }
  server.use(
    http.get(BRAINSTORM, () => {
      reads.brainstorm += 1
      return HttpResponse.json(idle)
    }),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => {
      reads.clarity += 1
      return HttpResponse.json({ ...fixtures.clarity, started: true, active_run: null })
    }),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  await waitFor(() => expect(reads.brainstorm).toBeGreaterThan(0))
  await waitFor(() => expect(reads.clarity).toBeGreaterThan(0))
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  await within(stages).findByText('Fidelity Review is not currently running.')
  expect(within(stages).getByText('Brainstorm').closest('li')).not.toHaveAttribute('aria-current', 'step')
  expect(within(stages).getByText('Fidelity Review').closest('li')).toHaveAttribute('aria-current', 'step')
  expect(within(stages).getByText('Fidelity Review is not currently running.')).toBeVisible()
  const user = userEvent.setup()
  await user.click(screen.getByRole('tab', { name: 'Run history' }))
  expect(screen.getByRole('list', { name: 'Project stages' })).toBeVisible()
})

it('shows_fidelity_handoff_failure_in_the_review_stage', async () => {
  const failureReason = 'The review worker could not be scheduled.'
  server.use(
    http.get(BRAINSTORM, () => HttpResponse.json({
      ...approvedBrainstorm(),
      automatic_handoff: { status: 'failed', reason: failureReason, mode: 'auto' },
    })),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json({
      ...fixtures.clarity,
      started: true,
      active_run: null,
    })),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  await within(stages).findByText('The Fidelity Foundation could not start automatically.')
  expect(within(stages).getByText('Fidelity Review').closest('li')).toHaveAttribute('aria-current', 'step')
  expect(within(stages).getByText('The Fidelity Foundation could not start automatically.')).toBeVisible()
  expect(within(stages).getByText(failureReason)).toBeVisible()
})

it('surfaces_fidelity_status_read_errors', async () => {
  server.use(
    http.get(BRAINSTORM, () => HttpResponse.json(approvedBrainstorm())),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json(
      { detail: 'The status service is unavailable.' },
      { status: 503 },
    )),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  await within(stages).findByText('Could not load Fidelity Review status.')
  expect(within(stages).getByText('Could not load Fidelity Review status.')).toBeVisible()
  expect(within(stages).getByText('The status service is unavailable.')).toBeVisible()
})

it.each([
  ['completed', 'Fidelity Foundation work is complete.'],
  ['failed', 'The Fidelity Foundation run failed.'],
  ['aborted', 'The Fidelity Foundation run was stopped.'],
])('keeps_fidelity_review_visible_when_run_is_%s', async (status, message) => {
  server.use(
    http.get(BRAINSTORM, () => HttpResponse.json(approvedBrainstorm())),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => HttpResponse.json({
      ...fixtures.clarity,
      started: true,
      active_run: {
        ...fixtures.runGate,
        id: `run_clarity_${status}`,
        workflow_id: 'clarity',
        status,
        error: status === 'failed' ? 'The document validation failed.' : null,
      },
    })),
  )
  renderApp(null, { route: `${ROUTE}/foundation` })
  const stages = await screen.findByRole('list', { name: 'Project stages' })
  await within(stages).findByText(message)
  expect(within(stages).getByText('Fidelity Review').closest('li')).toHaveAttribute('aria-current', 'step')
  expect(within(stages).getByText(message)).toBeVisible()
  if (status === 'failed') {
    expect(within(stages).getByText('The document validation failed.')).toBeVisible()
  }
})

it('does not abort or reset when the user cancels the reset confirmation', async () => {
  let abortCalls = 0
  let resetCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('running'))),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return HttpResponse.json({})
    }),
    http.post(`${BRAINSTORM}/reset`, () => {
      resetCalls += 1
      return HttpResponse.json({})
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Reset brainstorm' }))
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Reset this brainstorm?' })).toBeVisible())
  expect(within(screen.getByRole('dialog')).getByText(
    'The active brainstorm will stop, and its history will remain available. Reset clears the current conversation and removes only the unapproved working design-summary draft. Approved design summaries, the published foundation, and other project files are preserved.',
  )).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))

  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(abortCalls).toBe(0)
  expect(resetCalls).toBe(0)
})

it('aborts and waits for the current run, then resets with its saved Clarity choice', async () => {
  const runStatuses: string[] = []
  const resetBodies: unknown[] = []
  let runReads = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('running'))),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => HttpResponse.json({ status: 'running' })),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => {
      runReads += 1
      const status = runReads < 4 ? 'running' : 'completed'
      runStatuses.push(status)
      return HttpResponse.json({ id: OLD_RUN_ID, status })
    }),
    http.post(`${BRAINSTORM}/reset`, async ({ request }) => {
      resetBodies.push(await request.json())
      expect(runStatuses).toContain('running')
      expect(runStatuses.at(-1)).toBe('completed')
      return HttpResponse.json({ run_id: 'run_fresh', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Reset brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Reset brainstorm now' }))

  await act(async () => {
    await expect.poll(() => resetBodies, { timeout: 8_000 }).toEqual([{ then_clarity: true }])
  })
}, 10_000)

it('resets to an empty conversation that waits for the person to start', async () => {
  let resetCalls = 0
  let startCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(BRAINSTORM, () =>
      HttpResponse.json(
        // the approved summary survives a reset: the panel must still show an empty slate
        resetCalls
          ? { ...approvedBrainstorm(), active_run: null, turn: null, cleared: true }
          : activeBrainstorm('paused'),
      ),
    ),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity/questions`, () =>
      HttpResponse.json([
        {
          id: 'Q-001', kind: 'setup', document: null, question: 'Which documents should this project have?',
          options: [], recommended: null, free_text: true, approver: null, answer: 'All of them',
        },
      ]),
    ),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(resetCalls ? [] : oldConversation)),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => HttpResponse.json({ status: 'aborted' })),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () => HttpResponse.json({ id: OLD_RUN_ID, status: 'aborted' })),
    http.post(`${BRAINSTORM}/reset`, () => {
      resetCalls += 1
      return HttpResponse.json({ run_id: null, reset_from: OLD_RUN_ID }, { status: 202 })
    }),
    http.post(BRAINSTORM, () => {
      startCalls += 1
      return HttpResponse.json(freshStartedRun('run_fresh'), { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Reset brainstorm' }))
  await user.click(screen.getByRole('button', { name: 'Reset brainstorm now' }))

  // one confirmation is enough, and nothing starts until the person asks
  await waitFor(() => expect(resetCalls).toBe(1))
  await waitFor(() =>
    expect(screen.queryByRole('dialog', { name: 'Reset this brainstorm?' })).not.toBeInTheDocument(),
  )
  await waitFor(() => expect(screen.queryByText('Keep the existing conversation')).not.toBeInTheDocument())
  expect(await screen.findByRole('button', { name: 'Start Brainstorming' })).toBeEnabled()
  expect(await screen.findByText('Brainstorm reset · send an opening message to start')).toBeVisible()
  expect(screen.queryByText(/Brainstorm complete/)).not.toBeInTheDocument()
  expect(screen.queryByText('Answered questions')).not.toBeInTheDocument()
  expect(screen.getByText(/Describe what you want to build/)).toBeVisible()
  const stages = screen.getByRole('list', { name: 'Project stages' })
  const brainstormStage = within(stages).getByText('Brainstorm').closest('li')!
  expect(within(brainstormStage).getByText('Not started')).toBeVisible()
  expect(within(brainstormStage).queryByText('Complete')).not.toBeInTheDocument()
  expect(startCalls).toBe(0)
  expect(resetCalls).toBe(1)
})

it('keeps looking for the Fidelity run the server starts after the summary is approved', async () => {
  let finished = false
  let clarityReads = 0
  const clarityRun = {
    id: 'run_fidelity', workflow_id: 'clarity', status: 'running', created_at: '2026-12-05T12:00:00Z',
  }
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(BRAINSTORM, () =>
      HttpResponse.json(
        finished
          ? { ...approvedBrainstorm(), active_run: null, turn: null, then_clarity: false }
          : { ...activeBrainstorm('running'), then_clarity: true },
      ),
    ),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
    http.get(`${DEMO_URL}/repos/${REPO}/clarity`, () => {
      // the server starts Fidelity Review a moment after the brainstorm's run returns
      if (finished) clarityReads += 1
      return HttpResponse.json({
        ...fixtures.clarity,
        active_run: finished && clarityReads > 2 ? clarityRun : null,
      })
    }),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}/events`, async () => {
      await delay(200)
      finished = true
      return new HttpResponse(
        `id: 1\nevent: run_finished\ndata: ${JSON.stringify({ seq: 1, ts: '2026-12-05T12:00:00Z', type: 'run_finished', run_id: OLD_RUN_ID, status: 'completed' })}\n\nevent: end\ndata: {"status":"completed"}\n\n`,
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    }),
  )

  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Design summary approved · starting Fidelity Review…', {}, { timeout: 4_000 })).toBeVisible()
  await waitFor(() => expect(clarityReads).toBeGreaterThan(2), { timeout: 8_000 })
  await waitFor(
    () => expect(screen.queryByText('Design summary approved · starting Fidelity Review…')).not.toBeInTheDocument(),
    { timeout: 4_000 },
  )
}, 15_000)

it('keeps the existing conversation and confirmation available after abort or reset fails', async () => {
  let abortCalls = 0
  let resetCalls = 0
  server.use(
    http.get(FOUNDATION, () => HttpResponse.json({ working: [], published: [], published_commit: null })),
    http.get(BRAINSTORM, () => HttpResponse.json(activeBrainstorm('failed'))),
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
    http.get(`${DEMO_URL}/runs/${OLD_RUN_ID}`, () =>
      HttpResponse.json({ id: OLD_RUN_ID, status: abortCalls >= 2 ? 'aborted' : 'failed' }),
    ),
    http.post(`${DEMO_URL}/runs/${OLD_RUN_ID}/abort`, () => {
      abortCalls += 1
      return abortCalls === 1
        ? HttpResponse.json({ detail: 'abort failed' }, { status: 500 })
        : HttpResponse.json({ id: OLD_RUN_ID, status: 'aborted' })
    }),
    http.post(`${BRAINSTORM}/reset`, () => {
      resetCalls += 1
      return resetCalls === 1
        ? HttpResponse.json({ detail: 'reset failed' }, { status: 500 })
        : HttpResponse.json({ run_id: 'run_fresh', status: 'running', warnings: [] }, { status: 202 })
    }),
  )

  const user = userEvent.setup()
  renderApp(null, { route: `${ROUTE}/foundation` })
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  await user.click(await screen.findByRole('button', { name: 'Reset brainstorm' }))

  await user.click(screen.getByRole('button', { name: 'Reset brainstorm now' }))
  await expect.poll(() => abortCalls).toBe(1)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Reset brainstorm now' })).toBeEnabled())
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  expect(screen.getByRole('dialog', { name: 'Reset this brainstorm?' })).toBeVisible()
  expect(resetCalls).toBe(0)

  await user.click(screen.getByRole('button', { name: 'Reset brainstorm now' }))
  await expect.poll(() => resetCalls).toBe(1)
  await waitFor(() => expect(screen.getByRole('button', { name: 'Reset brainstorm now' })).toBeEnabled())
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
  expect(screen.getByRole('dialog', { name: 'Reset this brainstorm?' })).toBeVisible()
  expect(abortCalls).toBe(2)
  expect(resetCalls).toBe(1)

  await user.click(screen.getByRole('button', { name: 'Reset brainstorm now' }))
  await expect.poll(() => resetCalls).toBe(2)
  expect(abortCalls).toBe(2)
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
    http.get(`${BRAINSTORM}/messages`, () => HttpResponse.json(oldConversation)),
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

  await user.click(screen.getByRole('tab', { name: 'Fidelity Foundation' }))
  expect(await screen.findByText('Keep the existing conversation')).toBeVisible()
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
