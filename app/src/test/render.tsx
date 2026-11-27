import { render, type RenderOptions } from '@testing-library/react'
import type { ReactElement, ReactNode } from 'react'
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom'
import { Providers } from '@/app/Providers'
import { createQueryClient } from '@/api/queries'
import { ServerStore } from '@/api/servers'
import type { ServerConn, TokenSet } from '@/platform/bridge'
import { routerFuture, routes as appRoutes } from '@/routes'
import { DEMO_URL, fixtures } from './msw/handlers'
import { memoryPlatform } from './memoryPlatform'

/** The demo server as a seeded connection (auth off, like the fixtures). */
export const demoServer: ServerConn = {
  id: 'srv_demo',
  url: DEMO_URL,
  name: fixtures.server.name,
  version: fixtures.server.version,
  auth: { ...fixtures.server.auth },
}

export interface RenderAppOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Starting URL (default `/`). */
  route?: string
  /** Server connections to seed (default: the demo server). Pass [] for none. */
  servers?: ServerConn[]
  tokens?: Record<string, TokenSet>
  /** Default: the first server. */
  activeId?: string | null
  /**
   * Routes to render. Default: the app's routes (AppShell, every screen). Pass your own to
   * render `ui` alone, e.g. `[{ path: '/p/:repo', element: <DashboardScreen /> }]`.
   */
  routes?: RouteObject[]
}

/**
 * Render inside the app's providers with a fresh QueryClient (retry off), an in-memory
 * server store seeded with the demo server, and a memory router.
 *
 *   renderApp(null, { route: '/p/billing-engine-v2' })                 // the whole app
 *   renderApp(<DashboardScreen />, { route: '/p/billing-engine-v2', path: '/p/:repo' })
 */
export function renderApp(ui: ReactElement | null, opts: RenderAppOptions & { path?: string } = {}) {
  const servers = opts.servers ?? [demoServer]
  const platform = memoryPlatform({
    servers,
    tokens: opts.tokens,
    activeId: opts.activeId === undefined ? (servers[0]?.id ?? null) : opts.activeId,
  })
  const store = new ServerStore({ platform })
  const queryClient = createQueryClient({ test: true })
  const routes: RouteObject[] =
    opts.routes ?? (ui ? [{ path: opts.path ?? '*', element: ui }, { path: '*', element: ui }] : appRoutes)
  const router = createMemoryRouter(routes, { initialEntries: [opts.route ?? '/'], future: routerFuture })
  const Wrapper = ({ children }: { children?: ReactNode }) => (
    <Providers queryClient={queryClient} store={store}>
      {children}
    </Providers>
  )
  const result = render(<RouterProvider router={router} future={{ v7_startTransition: true }} />, {
    wrapper: Wrapper,
    ...opts,
  })
  return { ...result, router, store, platform, queryClient }
}
