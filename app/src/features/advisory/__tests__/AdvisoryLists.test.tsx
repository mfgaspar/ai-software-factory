import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { fixtures } from '@/test/msw/handlers'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { AdvisoryLists } from '../AdvisoryLists'

const REPO = 'billing-engine-v2'

function setup(repos = [REPO]) {
  const spy = vi.fn()
  const user = userEvent.setup()
  renderApp(<AdvisoryLists repos={repos} showRepo={repos.length > 1} onShowMe={spy} />)
  return { spy, user }
}

describe('AdvisoryLists', () => {
  it('lists what needs you, gates first, with the fixture items', async () => {
    setup()
    const forYou = await screen.findByRole('region', { name: 'Action needed' })
    expect(await within(forYou).findByText('4 not started yet')).toBeInTheDocument()
    const keys = within(forYou).getAllByTestId('advisory-row').map((r) => r.dataset.key)
    expect(keys.slice(0, 2)).toEqual(['CB-6', 'CB-7'])
    expect(keys).toEqual(expect.arrayContaining(['CB-8', 'CB-9', 'CB-12', 'CB-13', 'CB-10']))
    expect(keys).not.toContain('CB-11')
  })

  it('heads the Action needed list with a visible heading', async () => {
    setup()
    const forYou = await screen.findByRole('region', { name: 'Action needed' })
    expect(within(forYou).getByRole('heading', { level: 2, name: 'Action needed' })).toBeInTheDocument()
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
    expect(within(screen.getByRole('region', { name: 'Action needed' })).getAllByTestId('advisory-row').length).toBeGreaterThan(0)
  })

  it("sends a row's action to that row's own repo", async () => {
    const posts: string[] = []
    const base = fixtures.workItems.find((i) => i.key === 'CB-12')!
    server.use(
      http.get(`${DEMO_URL}/repos/payments-api/work-items`, () => HttpResponse.json([{ ...base, key: 'PA-1' }])),
      http.post(`${DEMO_URL}/repos/:repo/work-items/:key/:action`, ({ request }) => {
        posts.push(new URL(request.url).pathname)
        return HttpResponse.json(base)
      }),
    )
    const { user } = setup([REPO, 'payments-api'])
    await user.click(await screen.findByRole('button', { name: 'Relaunch PA-1' }))
    expect(posts).toEqual(['/repos/payments-api/work-items/PA-1/retry'])
  })

  it('claims nothing while loading or when every project failed', async () => {
    server.use(http.get(`${DEMO_URL}/repos/:repo/work-items`, () => HttpResponse.json({ error: 'boom' }, { status: 500 })))
    setup()
    expect(screen.queryByText('Nothing needs you right now.')).not.toBeInTheDocument()
    expect(await screen.findByText(`Couldn't load ${REPO}.`)).toBeInTheDocument()
    expect(screen.queryByText('Nothing needs you right now.')).not.toBeInTheDocument()
  })
})
