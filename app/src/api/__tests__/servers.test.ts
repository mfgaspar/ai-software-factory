import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { memoryPlatform } from '@/test/memoryPlatform'
import { ApiError } from '../client'
import { normalizeServerUrl, ServerStore } from '../servers'

const noError = (): never => {
  throw new Error('expected the request to fail')
}

describe('normalizeServerUrl', () => {
  it('adds a scheme and drops trailing slashes, query and hash', () => {
    expect(normalizeServerUrl(' 127.0.0.1:8765/ ')).toBe('http://127.0.0.1:8765')
    expect(normalizeServerUrl('localhost:8765')).toBe('http://localhost:8765')
    expect(normalizeServerUrl('compose.example.com/api/?x=1#y')).toBe('https://compose.example.com/api')
    expect(normalizeServerUrl('HTTP://Example.com')).toBe('http://example.com')
  })

  it('refuses what is not a URL', () => {
    expect(() => normalizeServerUrl('')).toThrow('Enter the server URL')
    expect(() => normalizeServerUrl('ftp://x')).toThrow('http')
  })
})

describe('ServerStore', () => {
  it('adds a server by URL from GET /server, persists it and makes it active', async () => {
    const platform = memoryPlatform()
    const store = new ServerStore({ platform })
    await store.init()
    const conn = await store.add('127.0.0.1:8765/')
    expect(conn).toMatchObject({ url: DEMO_URL, name: 'compose demo', version: fixtures.server.version })
    expect(conn.auth).toEqual({ enabled: false, issuer: null, client_id: null })
    expect(platform.saved.servers).toEqual([conn])
    expect(platform.saved.activeId).toBe(conn.id)
    expect(store.session(conn.id)).toBe('not_needed')

    // The same URL again is the same connection.
    await expect(store.add(DEMO_URL)).resolves.toEqual(conn)
    expect(platform.saved.servers).toHaveLength(1)

    // A new store over the same platform finds it again.
    const again = new ServerStore({ platform })
    await again.init()
    expect(again.getState()).toMatchObject({ ready: true, servers: [conn], activeId: conn.id })
  })

  it('says when a server is unreachable, and adds nothing', async () => {
    server.use(http.get('http://down.test/server', () => HttpResponse.error()))
    const platform = memoryPlatform()
    const store = new ServerStore({ platform })
    await store.init()
    const err = await store.add('http://down.test').then(noError, (e: unknown) => e as ApiError)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.detail).toMatch(/Can't reach http:\/\/down\.test/)
    expect(platform.saved.servers).toEqual([])
  })

  it('adds the default server to an empty list', async () => {
    const store = new ServerStore({ platform: memoryPlatform(), defaultServerUrl: DEMO_URL })
    await store.init()
    expect(store.getState().servers.map((s) => s.url)).toEqual([DEMO_URL])
    expect(store.active?.url).toBe(DEMO_URL)
  })

  it('renames and removes; removing the active one picks another', async () => {
    server.use(
      http.get('http://other.test/server', () =>
        HttpResponse.json({ name: 'other', version: '1', auth: { enabled: true, issuer: 'https://dex.test', client_id: 'compose-desktop' } }),
      ),
    )
    const platform = memoryPlatform()
    const store = new ServerStore({ platform })
    await store.init()
    const a = await store.add(DEMO_URL)
    const b = await store.add('http://other.test')
    expect(store.session(b.id)).toBe('signed_out')
    await store.rename(a.id, 'Demo')
    expect(platform.saved.servers[0].name).toBe('Demo')
    await store.remove(a.id)
    expect(store.getState().activeId).toBe(b.id)
    expect(platform.saved.servers.map((s) => s.id)).toEqual([b.id])
  })

  it('a failed refresh signs the server out', async () => {
    const conn = {
      id: 'srv_x',
      url: 'http://auth.test',
      name: 'auth',
      version: '1',
      auth: { enabled: true, issuer: 'https://dex.test', client_id: 'compose-desktop' },
    }
    server.use(http.get('http://auth.test/server', () => HttpResponse.json({ name: 'auth', version: '1', auth: conn.auth })))
    const platform = memoryPlatform({
      servers: [conn],
      tokens: { srv_x: { idToken: 'a.b.c', refreshToken: null, expiresAt: Date.now() + 3_600_000 } },
    })
    const store = new ServerStore({ platform })
    await store.init()
    expect(store.session('srv_x')).toBe('signed_in')
    await expect(store.getToken('srv_x')).resolves.toBe('a.b.c')
    await expect(store.refresh('srv_x')).resolves.toBe(false)
    expect(store.session('srv_x')).toBe('signed_out')
    expect(platform.saved.tokens.srv_x).toBeUndefined()
    store.dispose()
  })
})
