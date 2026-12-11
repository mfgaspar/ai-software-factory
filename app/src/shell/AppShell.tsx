import { Suspense } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useServers } from '@/api/ServersProvider'
import { TourProvider } from '@/features/advisory/tour/TourProvider'
import { Button, Eyebrow, Panel } from '@/ui'
import { MobileHeader } from './MobileHeader'
import { Page, ScreenSkeleton } from './Page'
import { TopBar } from './TopBar'
import { useRouteAnnouncer } from './routeTitle'
import { useIsMobile } from './useIsMobile'

function SignInPrompt() {
  const { active, signIn } = useServers()
  const location = useLocation()
  if (!active) return null
  return (
    <Page className="max-w-[640px]">
      <Panel>
        <div className="flex flex-col gap-4 py-4">
          <Eyebrow>Sign in</Eyebrow>
          <h1 className="text-heading font-semibold">Sign in to {active.name}.</h1>
          <p className="text-sm text-muted">This server needs you to sign in before it shows anything.</p>
          <div>
            <Button variant="primary" onClick={() => void signIn(active.id, location.pathname + location.search)}>
              Sign in
            </Button>
          </div>
        </div>
      </Panel>
    </Page>
  )
}

/** Top bar (or the mobile header) over the current screen, inside the tour engine. Needs an active server. */
export function AppShell() {
  const { ready, active, session } = useServers()
  const mobile = useIsMobile()
  useRouteAnnouncer()
  if (!ready) return <ScreenSkeleton />
  if (!active) return <Navigate to="/connect" replace />
  const signedOut = session(active.id) === 'signed_out'
  return (
    <TourProvider>
      <div className="flex min-h-dvh flex-col desk:h-dvh desk:min-h-0">
        <a
          href="#main"
          className="sr-only z-50 rounded-control bg-ink px-3 py-2 font-mono text-xs text-inverse focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
        >
          Skip to content
        </a>
        {mobile ? <MobileHeader /> : <TopBar />}
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 desk:min-h-0 desk:overflow-hidden">
          {signedOut ? (
            <SignInPrompt />
          ) : (
            <Suspense fallback={<ScreenSkeleton />}>
              <Outlet />
            </Suspense>
          )}
        </main>
      </div>
    </TourProvider>
  )
}
