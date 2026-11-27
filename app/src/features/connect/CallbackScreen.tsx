import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { completeWebSignIn } from '@/api/auth'
import { errorMessage } from '@/api/client'
import { useServerStore } from '@/api/ServersProvider'
import { Button, Eyebrow, Spinner } from '@/ui'

/** /callback: Dex sends the browser back here with a code; finish the web sign-in. */
export function CallbackScreen() {
  const [params] = useSearchParams()
  const store = useServerStore()
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return // StrictMode runs effects twice; the code is single-use
    started.current = true
    void (async () => {
      try {
        await store.init()
        const done = await completeWebSignIn(params)
        if (!store.get(done.serverId)) throw new Error('That server is no longer in your list.')
        await store.setTokens(done.serverId, done.tokens)
        store.setActive(done.serverId)
        navigate(done.returnTo, { replace: true })
      } catch (err) {
        setError(errorMessage(err))
      }
    })()
  }, [params, store, navigate])

  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-4 px-4 py-24">
      <Eyebrow>Sign in</Eyebrow>
      {error ? (
        <>
          <h1 className="text-display font-semibold">Sign-in didn't finish.</h1>
          <p role="alert" className="font-mono text-sm text-critical-ink">
            {error}
          </p>
          <div>
            <Button asChild variant="primary">
              <Link to="/connect">Back to servers</Link>
            </Button>
          </div>
        </>
      ) : (
        <p className="flex items-center gap-2 font-mono text-sm">
          <Spinner label="Signing in" /> Signing you in…
        </p>
      )}
    </main>
  )
}

export default CallbackScreen
