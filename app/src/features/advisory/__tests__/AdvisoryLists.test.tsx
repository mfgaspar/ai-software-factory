import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { ItemActionsProvider } from '@/features/dashboard/ItemActions'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { AdvisoryLists } from '../AdvisoryLists'

const REPO = 'billing-engine-v2'

function setup(repos = [REPO]) {
  const spy = vi.fn()
  const user = userEvent.setup()
  renderApp(
    <ItemActionsProvider repo={REPO}>
      <AdvisoryLists repos={repos} showRepo={false} onShowMe={spy} />
    </ItemActionsProvider>,
  )
  return { spy, user }
}

describe('AdvisoryLists', () => {
  it('lists what needs you, gates first, with the fixture items', async () => {
    setup()
    const forYou = await screen.findByRole('region', { name: 'For you' })
    expect(await within(forYou).findByText('4 not started yet')).toBeInTheDocument()
    const keys = within(forYou).getAllByTestId('advisory-row').map((r) => r.dataset.key)
    expect(keys.slice(0, 2)).toEqual(['CB-6', 'CB-7'])
    expect(keys).toEqual(expect.arrayContaining(['CB-8', 'CB-9', 'CB-12', 'CB-13', 'CB-10']))
    expect(keys).not.toContain('CB-11')
  })

  it('folds queued items under Waiting on others', async () => {
    const { user } = setup()
    const others = await screen.findByRole('region', { name: /Waiting on others \(2\)/ })
    await user.click(within(others).getByRole('button', { name: /Waiting on others/ }))
    expect(within(others).getAllByText(/Waiting for capacity/)).toHaveLength(2)
  })

  it('Show me hands the row over', async () => {
    const { user, spy } = setup()
    await user.click(await screen.findByRole('button', { name: 'Show me CB-6' }))
    expect(spy).toHaveBeenCalledWith(
      expect.objectContaining({ repo: REPO, item: expect.objectContaining({ key: 'CB-6' }) }),
    )
  })

  it('says so when nothing needs you', async () => {
    server.use(http.get(`${DEMO_URL}/repos/:repo/work-items`, () => HttpResponse.json([])))
    setup()
    expect(await screen.findByText('Nothing needs you right now.')).toBeInTheDocument()
  })

  it('keeps the other projects when one fails', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/broken/work-items`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })),
    )
    setup([REPO, 'broken'])
    expect(await screen.findByText("Couldn't load broken.")).toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'For you' })).getAllByTestId('advisory-row').length).toBeGreaterThan(0)
  })
})
