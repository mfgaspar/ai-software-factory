import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

describe('Advisory button', () => {
  it('shows how many need you and starts the top one', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/' })
    const button = await screen.findByRole('button', { name: /^Advisory, \d+ need you$/ })
    await user.click(button)
    expect(await screen.findByRole('dialog', { name: 'This feature is paused at the plan review' })).toBeInTheDocument()
  })

  it('Next item goes on to the next one', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/' })
    await user.click(await screen.findByRole('button', { name: /^Advisory, \d+ need you$/ }))
    await screen.findByRole('dialog', { name: 'This feature is paused at the plan review' })
    const first = router.state.location.pathname
    // Walk the first tour's tour to its end card.
    for (let i = 0; i < 4 && !screen.queryByRole('button', { name: 'Next item' }); i++) {
      await user.click(await screen.findByRole('button', { name: /^(Next|Finish)$/ }))
    }
    await user.click(await screen.findByRole('button', { name: 'Next item' }))
    expect(await screen.findByRole('dialog', { name: 'This feature is paused at the plan review' })).toBeInTheDocument()
    // Every demo project has the same gate items: it moves on to the next row, in another place.
    await waitFor(() => expect(router.state.location.pathname).not.toBe(first))
    expect(router.state.location.pathname).toMatch(/^\/p\/[^/]+\/items\/CB-\d+$/)
  })

  it('Show me on a home row starts that row', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/' })
    // Every demo project has CB-13: take the first.
    await user.click((await screen.findAllByRole('button', { name: 'Show me CB-13' }))[0])
    // The demo fixture has no failed step card to point at, so the first step is skipped (after
    // the 2 s wait) and the tour carries on at Relaunch.
    expect(await screen.findByRole('dialog', { name: 'Click Relaunch' }, { timeout: 4000 })).toBeInTheDocument()
  })

  it('says so when nothing needs you', async () => {
    server.use(http.get(`${DEMO_URL}/repos/:repo/work-items`, () => HttpResponse.json([])))
    const user = userEvent.setup()
    renderApp(null, { route: '/' })
    await user.click(await screen.findByRole('button', { name: 'Advisory' }))
    expect(await screen.findAllByText('Nothing needs you right now.')).not.toHaveLength(0)
  })
})
