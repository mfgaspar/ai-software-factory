import { createBrowserRouter, Link, RouterProvider } from 'react-router-dom'
import { Button, Eyebrow } from '@/ui'
import { UiGallery } from '@/features/dev/UiGallery'

function Home() {
  return (
    <main className="mx-auto flex max-w-[640px] flex-col gap-6 px-6 py-24">
      <Eyebrow>Compose Build</Eyebrow>
      <h1 className="text-display font-semibold">Compose Build</h1>
      <p className="text-muted">The desktop and web app for the shared compose server.</p>
      <div>
        <Button asChild variant="primary">
          <Link to="/dev/ui">Open the UI gallery</Link>
        </Button>
      </div>
    </main>
  )
}

// Temporary routing; Task 3 replaces it with src/routes.tsx.
const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/dev/ui', element: <UiGallery /> },
], {
  future: {
    v7_relativeSplatPath: true,
    v7_fetcherPersist: true,
    v7_normalizeFormMethod: true,
    v7_partialHydration: true,
    v7_skipActionErrorRevalidation: true,
  },
})

export function App() {
  return <RouterProvider router={router} future={{ v7_startTransition: true }} />
}
