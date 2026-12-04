import { lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { Navigate, Outlet, useLocation, type RouteObject } from 'react-router-dom'
import { useServers } from '@/api/ServersProvider'
import { AppShell } from '@/shell/AppShell'
import { ScreenSkeleton } from '@/shell/Page'
import { NotFound, RouteError } from '@/shell/RouteError'

/** React.lazy for a module's default export, so each screen (and Monaco) is its own chunk. */
function screen(load: () => Promise<{ default: ComponentType }>) {
  const Lazy = lazy(load)
  return <Lazy />
}

const Connect = lazy(() => import('@/features/connect/ConnectScreen'))
const Callback = lazy(() => import('@/features/connect/CallbackScreen'))
// Dev only: in a production build this is null and the gallery's chunk isn't emitted.
const UiGallery = import.meta.env.DEV
  ? lazy(() => import('@/features/dev/UiGallery').then((m) => ({ default: m.UiGallery })))
  : null

/** `/p/<repo>/workflows` (older links): the workflows are the server's, at `/workflows`. */
function ToServerWorkflows() {
  const { search } = useLocation()
  return <Navigate to={`/workflows${search}`} replace />
}

function Bare({ children }: { children: ReactNode }) {
  return <Suspense fallback={<ScreenSkeleton />}>{children}</Suspense>
}

/** Connect is shown on its own; with no servers at all, every other route lands there. */
function ConnectGate() {
  const { ready } = useServers()
  if (!ready) return <ScreenSkeleton />
  return <Outlet />
}

export const routes: RouteObject[] = [
  {
    errorElement: <RouteError />,
    children: [
      { path: '/callback', element: <Bare><Callback /></Bare> },
      // The UI kit gallery is a development page: not in production builds (web or desktop).
      ...(UiGallery ? [{ path: '/dev/ui', element: <Bare><UiGallery /></Bare> }] : []),
      {
        element: <ConnectGate />,
        children: [{ path: '/connect', element: <Bare><Connect /></Bare> }],
      },
      {
        element: <AppShell />,
        errorElement: <RouteError />,
        children: [
          { index: true, element: screen(() => import('@/features/projects/ProjectsScreen')) },
          { path: '/new-project', element: screen(() => import('@/features/project-new/ProjectNewScreen')) },
          { path: '/audit', element: screen(() => import('@/features/audit/AuditScreen')) },
          { path: '/documentation', element: screen(() => import('@/features/documentation/DocumentationScreen')) },
          { path: '/settings', element: screen(() => import('@/features/settings/ServerSettingsScreen')) },
          { path: '/workflows', element: screen(() => import('@/features/workflows/WorkflowsScreen')) },
          {
            path: '/p/:repo',
            children: [
              { index: true, element: screen(() => import('@/features/dashboard/DashboardScreen')) },
              { path: 'foundation', element: screen(() => import('@/features/foundation/FoundationScreen')) },
              { path: 'setup', element: screen(() => import('@/features/project-new/ProjectSetupScreen')) },
              { path: 'new', element: screen(() => import('@/features/work-item-new/WorkItemNewScreen')) },
              { path: 'items/:key', element: screen(() => import('@/features/execution/ExecutionScreen')) },
              { path: 'items/:key/edit', element: screen(() => import('@/features/work-item-new/WorkItemNewScreen')) },
              // Workflows are the server's, not a project's: older links go to /workflows.
              { path: 'workflows', element: <ToServerWorkflows /> },
              { path: 'settings', element: screen(() => import('@/features/settings/RepoSettingsScreen')) },
            ],
          },
          { path: '*', element: <NotFound /> },
        ],
      },
    ],
  },
]

export const routerFuture = {
  v7_relativeSplatPath: true,
  v7_fetcherPersist: true,
  v7_normalizeFormMethod: true,
  v7_partialHydration: true,
  v7_skipActionErrorRevalidation: true,
} as const
