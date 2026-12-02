import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { expect, it } from 'vitest'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const ROUTE = `/p/${REPO}`
const FOUNDATION = `${DEMO_URL}/repos/${REPO}/foundation`
const brainstorm = {
  id: 'run_terminal', workflow_id: 'brainstorm', status: 'completed',
  created_at: '2026-11-28T12:00:00Z', started_at: null, verdict: null,
}
const clarity = { ...brainstorm, id: 'run_app', workflow_id: 'clarity', verdict: 'PASS' }

it('opens project foundation from the dashboard and keeps working and published documents separate', async () => {
  server.use(http.get(FOUNDATION, () => HttpResponse.json({
    published_commit: 'e67e159bbbca',
    published: [{ path: 'goal/rules.md', text: 'Approved rules' }],
    working: [{ path: 'goal/rules.md', text: 'Proposed rules' }],
  })))
  const user = userEvent.setup()
  renderApp(null, { route: ROUTE })
  await user.click(await screen.findByRole('link', { name: 'Foundation' }))
  expect(await screen.findByText('Approved rules')).toBeVisible()
  expect(screen.queryByText('Proposed rules')).not.toBeInTheDocument()
  await user.click(screen.getByRole('tab', { name: 'Working' }))
  expect(await screen.findByText('Proposed rules')).toBeVisible()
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
  expect(await screen.findByText('No foundation has been published yet.')).toBeVisible()
  await user.click(screen.getByRole('tab', { name: 'Run history' }))
  await user.click(await screen.findByRole('button', { name: /Brainstorm/ }))
  expect(await screen.findByText('CLI design decision')).toBeVisible()
  await user.click(screen.getByRole('button', { name: /Clarity.*PASS/ }))
  const panel = screen.getByRole('tabpanel', { name: 'Run history' })
  expect(await within(panel).findByText('Verdict: PASS')).toBeVisible()
  expect(within(panel).getByText('No saved steps for this run.')).toBeVisible()
})
