import type { Platform } from '@/platform'
import type { ServerConn, TokenSet } from '@/platform/bridge'

/** An in-memory platform for tests (no browser storage, no bridge). */
export function memoryPlatform(
  init: { servers?: ServerConn[]; tokens?: Record<string, TokenSet>; activeId?: string | null; kind?: 'web' | 'desktop' } = {},
): Platform & { saved: { servers: ServerConn[]; tokens: Record<string, TokenSet>; activeId: string | null } } {
  const saved = {
    servers: [...(init.servers ?? [])],
    tokens: { ...(init.tokens ?? {}) },
    activeId: init.activeId ?? null,
  }
  return {
    saved,
    kind: init.kind ?? 'web',
    os: null,
    loadServers: async () => [...saved.servers],
    saveServers: async (list) => {
      saved.servers = [...list]
    },
    loadTokens: async (id) => saved.tokens[id] ?? null,
    saveTokens: async (id, t) => {
      saved.tokens[id] = t
    },
    clearTokens: async (id) => {
      delete saved.tokens[id]
    },
    loadActiveServerId: () => saved.activeId,
    saveActiveServerId: (id) => {
      saved.activeId = id
    },
    openExternal: async () => {},
    desktopNotifications: null,
    desktopAuth: null,
  }
}
