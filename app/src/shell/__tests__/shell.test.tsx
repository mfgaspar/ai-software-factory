import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderApp } from '@/test/render'
import { fixtures } from '@/test/msw/handlers'
import { parseRange } from '../dateRange'

/** `width` in px: answers the app's max-width queries the way a browser that wide would. */
function mockViewport(mobile: boolean, width = mobile ? 390 : 1440) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: (() => {
          const max = /max-width:\s*(\d+)px/.exec(query)
          return max ? width <= Number(max[1]) : false
        })(),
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

afterEach(() => vi.restoreAllMocks())

describe('AppShell (desktop)', () => {
  it('shows the server and project switchers and the spend from the fixtures', async () => {
    renderApp(null, { route: '/p/billing-engine-v2' })
    expect(await screen.findByRole('button', { name: 'Server: compose demo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Project: billing-engine-v2' })).toBeInTheDocument()
    expect(await screen.findByTestId('total-spend')).toHaveTextContent('$7.21')
    expect(screen.getByRole('link', { name: 'Compose Build' })).toHaveAttribute('href', '/p/billing-engine-v2')
    expect(screen.getByRole('link', { name: 'Workflows' })).toHaveAttribute('href', '/p/billing-engine-v2/workflows')
    expect(screen.getByRole('link', { name: /New Feature \/ Bug/ })).toHaveAttribute('href', '/p/billing-engine-v2/new')
    // The dashboard rendered inside the shell.
    expect(await screen.findByRole('heading', { level: 1, name: 'billing-engine-v2' })).toBeInTheDocument()
  })

  it('lists both projects with their needs-attention counts and switches project', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/p/billing-engine-v2/workflows?since=30d' })
    await user.click(await screen.findByRole('button', { name: 'Project: billing-engine-v2' }))
    const menu = await screen.findByRole('menu')
    const items = within(menu).getAllByRole('menuitemradio')
    expect(items.map((i) => i.textContent)).toEqual([
      expect.stringContaining('billing-engine-v2'),
      expect.stringContaining('payments-api'),
    ])
    const billingAttention = fixtures.repoDashboard.counts.needs_attention.total
    await waitFor(() => expect(within(items[0]).getByLabelText(`${billingAttention} need attention`)).toBeInTheDocument())
    expect(within(menu).getByRole('menuitem', { name: /New project/ })).toBeInTheDocument()
    await user.click(items[1])
    // Keeps the section and the date range.
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/payments-api/workflows'))
    expect(router.state.location.search).toBe('?since=30d')
  })

  it('switches the date range in the URL', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/p/billing-engine-v2' })
    await user.click(await screen.findByRole('combobox', { name: 'Date range' }))
    await user.click(await screen.findByRole('option', { name: 'Last 30 days' }))
    await waitFor(() => expect(router.state.location.search).toBe('?since=30d'))
    expect(screen.getByRole('combobox', { name: 'Date range' })).toHaveTextContent('Last 30 days')
  })

  it('shows the person menu: name, Admin, sign-in off', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/p/billing-engine-v2' })
    await user.click(await screen.findByRole('button', { name: 'Account: local' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByText('Admin')).toBeInTheDocument()
    expect(within(menu).getByRole('menuitem', { name: /Sign-in is off/ })).toHaveAttribute('aria-disabled', 'true')
  })

  it('redirects / to the first project', async () => {
    const { router } = renderApp(null, { route: '/' })
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/billing-engine-v2'))
  })

  it('sends people without a server to /connect', async () => {
    const { router } = renderApp(null, { route: '/p/billing-engine-v2', servers: [] })
    await waitFor(() => expect(router.state.location.pathname).toBe('/connect'))
  })
})

describe('AppShell (narrow desktop, under 1200 px)', () => {
  it('folds Workflows / Audit / Settings into More and shortens the New button', async () => {
    mockViewport(false, 1024)
    const user = userEvent.setup()
    const { router } = renderApp(null, { route: '/p/billing-engine-v2?since=30d' })
    const newItem = await screen.findByRole('link', { name: 'New Feature / Bug' })
    expect(newItem).toHaveTextContent(/^\s*New\s*$/)
    expect(newItem).toHaveAttribute('href', '/p/billing-engine-v2/new?since=30d')
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Workflows' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Compose Build' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Workflows', 'Audit', 'Settings'])
    await user.click(within(menu).getByRole('menuitem', { name: 'Audit' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/audit'))
    expect(router.state.location.search).toBe('?since=30d')
  })

  it('keeps the full links from 1200 px', async () => {
    mockViewport(false, 1200)
    renderApp(null, { route: '/p/billing-engine-v2' })
    expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: /New Feature \/ Bug/ })).toHaveTextContent('New Feature / Bug')
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument()
  })
})

describe('AppShell (mobile)', () => {
  it('hides Workflows, New project and New Feature / Bug', async () => {
    mockViewport(true)
    const user = userEvent.setup()
    renderApp(null, { route: '/p/billing-engine-v2' })
    const project = await screen.findByRole('button', { name: 'Project: billing-engine-v2' })
    expect(screen.getByRole('combobox', { name: 'Date range' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Workflows' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /New Feature \/ Bug/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /New Feature \/ Bug/ })).not.toBeInTheDocument()

    await user.click(project)
    const projects = await screen.findByRole('menu')
    expect(within(projects).queryByRole('menuitem', { name: /New project/ })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')

    await user.click(screen.getByRole('button', { name: 'Menu' }))
    const menu = await screen.findByRole('menu')
    expect(within(menu).getByRole('menuitem', { name: 'Audit' })).toBeInTheDocument()
    expect(within(menu).queryByRole('menuitem', { name: 'Workflows' })).not.toBeInTheDocument()
  })
})

describe('parseRange', () => {
  it('defaults to the last 7 days from local midnight', () => {
    const r = parseRange(null, null, '2026-11-27')
    expect(r.preset).toBe('7d')
    expect(r.window.since).toBe(new Date(2026, 10, 21).toISOString())
    expect(r.window.until).toBeUndefined()
  })
  it('reads 30d and custom days (until inclusive)', () => {
    expect(parseRange('30d', null, '2026-11-27').window.since).toBe(new Date(2026, 9, 29).toISOString())
    const c = parseRange('2026-11-01', '2026-11-10')
    expect(c.preset).toBe('custom')
    expect(c.window).toEqual({ since: new Date(2026, 10, 1).toISOString(), until: new Date(2026, 10, 11).toISOString() })
  })
})
