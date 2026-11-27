import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { MotionGlobalConfig } from 'motion/react'
import { afterEach } from 'vitest'

// Finish Framer Motion animations instantly so exit/enter don't stall tests.
MotionGlobalConfig.skipAnimations = true

afterEach(() => cleanup())

// --- jsdom gaps Radix relies on ---
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

const proto = window.HTMLElement.prototype
proto.hasPointerCapture ??= () => false
proto.setPointerCapture ??= () => {}
proto.releasePointerCapture ??= () => {}
proto.scrollIntoView ??= () => {}

window.DOMRect ??= class {
  x = 0; y = 0; width = 0; height = 0; top = 0; right = 0; bottom = 0; left = 0
  toJSON() { return this }
  static fromRect() { return new DOMRect() }
} as unknown as typeof DOMRect

// jsdom's AbortSignal isn't Node's: React Router's data router builds a Request with one on
// every navigation, which Node's Request refuses. Leave the signal out (tests don't need it).
const NativeRequest = globalThis.Request
globalThis.Request = class Request extends NativeRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    if (init?.signal) {
      const rest = { ...init }
      delete rest.signal
      super(input, rest)
    } else {
      super(input, init)
    }
  }
} as typeof globalThis.Request

// --- MSW: every request in tests is answered by src/test/msw/handlers.ts ---
import { afterAll, beforeAll } from 'vitest'
import { server } from './msw/server'

beforeAll(() => {
  server.listen({ onUnhandledRequest: 'error' })
  // jsdom's AbortSignal isn't the one Node's fetch (undici) accepts: drop it from the request
  // and honour it here instead, so aborting still rejects like a real fetch.
  const mswFetch = globalThis.fetch
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const signal = init?.signal
    if (!signal) return mswFetch(input, init)
    const rest = { ...init }
    delete rest.signal
    if (signal.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'))
    return new Promise<Response>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      mswFetch(input, rest).then(resolve, reject)
    })
  }
})
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
