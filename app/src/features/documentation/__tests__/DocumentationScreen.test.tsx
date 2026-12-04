import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { demoServer, renderApp } from '@/test/render'
import { DocumentationScreen } from '../DocumentationScreen'

function mockMobileViewport() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query.includes('max-width: 767px'),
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

describe('DocumentationScreen', () => {
  it('shows the handbook topics and preserves unrelated query params when a topic is selected', async () => {
    const user = userEvent.setup()
    const { router } = renderApp(<DocumentationScreen />, { route: '/documentation?since=30d' })
    expect(await screen.findByRole('heading', { level: 2, name: 'Getting started' })).toBeInTheDocument()

    const topics = screen.getByRole('navigation', { name: 'Documentation topics' })
    expect(within(topics).getAllByRole('link')).toHaveLength(14)
    const connect = within(topics).getByRole('link', { name: /Connect to a server/ })
    expect(within(connect).getByText('Add a Compose server, sign in, and choose where to work.')).toBeInTheDocument()
    expect(within(topics).getByRole('heading', { name: 'Project setup' })).toBeInTheDocument()
    await user.click(connect)

    await waitFor(() => expect(router.state.location.search).toBe('?since=30d&section=connect'))
    expect(await screen.findByRole('heading', { level: 2, name: 'Connect to a server' })).toBeInTheDocument()
    expect(within(topics).getByRole('link', { name: /Connect to a server/ })).toHaveAttribute('aria-current', 'page')
  })

  it('falls back to the overview for an unknown topic', async () => {
    renderApp(<DocumentationScreen />, { route: '/documentation?section=not-a-topic&since=30d' })

    expect(await screen.findByRole('heading', { level: 2, name: 'Getting started' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Documentation topics' })).toBeInTheDocument()
  })

  it('explains desktop action notifications and the web limitation', async () => {
    const user = userEvent.setup()
    renderApp(<DocumentationScreen />, { route: '/documentation' })

    await user.click(await screen.findByRole('link', { name: /Dashboard and queue/ }))

    expect(await screen.findByRole('heading', { level: 3, name: 'Get notified when work needs you' })).toBeInTheDocument()
    expect(screen.getByText(/The web app keeps the Advisory Tour list but does not send operating system notifications\./)).toBeInTheDocument()
  })

  it('links to the active server API docs and OpenAPI specification', async () => {
    renderApp(<DocumentationScreen />, {
      route: '/documentation?section=api-reference',
      servers: [{ ...demoServer, url: `${demoServer.url}/` }],
    })

    expect(await screen.findByRole('heading', { level: 2, name: 'API reference' })).toBeInTheDocument()
    const docsLink = screen.getByRole('link', { name: 'Interactive API docs' })
    const specLink = screen.getByRole('link', { name: 'OpenAPI specification (JSON)' })

    const baseUrl = demoServer.url.replace(/\/+$/, '')
    expect(docsLink).toHaveAttribute('href', `${baseUrl}/docs`)
    expect(specLink).toHaveAttribute('href', `${baseUrl}/openapi.json`)
    for (const link of [docsLink, specLink]) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noreferrer')
    }
  })

  it('prompts to connect when no active server is available for API docs', async () => {
    renderApp(<DocumentationScreen />, {
      route: '/documentation?section=api-reference',
      servers: [],
    })

    expect(await screen.findByText(/Connect to a server to open its API reference/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Interactive API docs' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'OpenAPI specification (JSON)' })).not.toBeInTheDocument()
  })

  it('uses a compact topic selector on mobile and updates the article', async () => {
    mockMobileViewport()
    const user = userEvent.setup()
    const { router } = renderApp(<DocumentationScreen />, { route: '/documentation?since=30d' })

    const selector = await screen.findByRole('combobox', { name: 'Documentation topic' })
    expect(screen.queryByRole('navigation', { name: 'Documentation topics' })).not.toBeInTheDocument()
    await user.click(selector)
    await user.click(await screen.findByRole('option', { name: 'Audit' }))

    await waitFor(() => expect(router.state.location.search).toBe('?since=30d&section=audit'))
    expect(await screen.findByRole('heading', { level: 2, name: 'Audit' })).toBeInTheDocument()
  })
})
