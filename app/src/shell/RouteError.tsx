import { isRouteErrorResponse, Link, useRouteError } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import { Button, Eyebrow } from '@/ui'

/** Error boundary for the routes: says what went wrong without a stack trace. */
export function RouteError() {
  const error = useRouteError()
  const notFound = isRouteErrorResponse(error) && error.status === 404
  const message = isRouteErrorResponse(error) ? error.statusText || `Error ${error.status}` : errorMessage(error)
  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-4 px-4 py-24">
      <Eyebrow>{notFound ? 'Not found' : 'Something went wrong'}</Eyebrow>
      <h1 className="text-display font-semibold">{notFound ? "There's nothing here." : 'This screen hit an error.'}</h1>
      {!notFound && <p className="font-mono text-sm break-words text-critical-ink">{message}</p>}
      <div className="flex flex-wrap gap-3">
        <Button asChild variant="primary">
          <Link to="/">Go to the dashboard</Link>
        </Button>
        <Button variant="secondary" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </div>
    </main>
  )
}

export function NotFound() {
  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-4 px-4 py-24">
      <Eyebrow>Not found</Eyebrow>
      <h1 className="text-display font-semibold">There's nothing here.</h1>
      <div>
        <Button asChild variant="primary">
          <Link to="/">Go to the dashboard</Link>
        </Button>
      </div>
    </main>
  )
}
