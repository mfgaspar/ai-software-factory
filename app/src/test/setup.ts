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
