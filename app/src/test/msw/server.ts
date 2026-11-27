import { setupServer } from 'msw/node'
import { handlers } from './handlers'

/**
 * The MSW server for tests. src/test/setup.ts starts it (unhandled requests are errors) and
 * resets per-test overrides after each test. Add overrides with `server.use(...)`.
 */
export const server = setupServer(...handlers)
