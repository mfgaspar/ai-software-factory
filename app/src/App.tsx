import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { routerFuture, routes } from './routes'

// Browser routing works in Electron too: it serves the build from app:// with SPA fallback.
const router = createBrowserRouter(routes, { future: routerFuture })

export function App() {
  return <RouterProvider router={router} future={{ v7_startTransition: true }} />
}
