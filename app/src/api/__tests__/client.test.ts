import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { server } from '@/test/msw/server'
import { ApiClient, ApiError, NETWORK_ERROR, queryString, renderDetail } from '../client'

const noError = (): never => {
  throw new Error('expected the request to fail')
}

const BASE = 'http://api.test'

describe('ApiClient', () => {
  it('sends the bearer from the session and parses JSON', async () => {
    let auth: string | null = null
    server.use(
      http.get(`${BASE}/me`, ({ request }) => {
        auth = request.headers.get('authorization')
        return HttpResponse.json({ id: 'u1' })
      }),
    )
    const api = new ApiClient({ baseUrl: `${BASE}/`, getToken: () => 'tok-1' })
    await expect(api.get('/me')).resolves.toEqual({ id: 'u1' })
    expect(auth).toBe('Bearer tok-1')
  })

  it('sends no Authorization header without a token', async () => {
    let auth: string | null = 'unset'
    server.use(
      http.get(`${BASE}/me`, ({ request }) => {
        auth = request.headers.get('authorization')
        return HttpResponse.json({})
      }),
    )
    await new ApiClient({ baseUrl: BASE, getToken: () => null }).get('/me')
    expect(auth).toBeNull()
  })

  it('leaves empty query values out', () => {
    expect(queryString({ a: 1, b: undefined, c: null, d: '', e: false, f: ['x', 'y'] })).toBe('?a=1&e=false&f=x&f=y')
  })

  it('turns a string detail into ApiError with problems', async () => {
    server.use(
      http.post(`${BASE}/repos/app/runs`, () =>
        HttpResponse.json(
          { detail: "The consolidation foundation doesn't pass.", problems: [{ message: 'x', fix: 'compose consolidation validate' }] },
          { status: 409 },
        ),
      ),
    )
    const err = await new ApiClient({ baseUrl: BASE }).post('/repos/app/runs', {}).then(noError, (e: unknown) => e as ApiError)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 409, detail: "The consolidation foundation doesn't pass." })
    expect(err.problems).toEqual([{ message: 'x', fix: 'compose consolidation validate' }])
  })

  it("renders FastAPI's 422 arrays readably", async () => {
    server.use(
      http.post(`${BASE}/server/settings`, () =>
        HttpResponse.json(
          {
            detail: [
              { type: 'less_than_equal', loc: ['body', 'capacity'], msg: 'Input should be less than or equal to 50' },
              { type: 'missing', loc: ['query', 'repo'], msg: 'Field required' },
            ],
          },
          { status: 422 },
        ),
      ),
    )
    const err = await new ApiClient({ baseUrl: BASE }).post('/server/settings', { capacity: 99 }).then(noError, (e: unknown) => e as ApiError)
    expect(err.status).toBe(422)
    expect(err.detail).toBe('capacity: Input should be less than or equal to 50; repo: Field required')
    expect(renderDetail([])).toBe('Request failed')
  })

  it('falls back to the status line for a body without detail', async () => {
    server.use(http.get(`${BASE}/x`, () => new HttpResponse('oops', { status: 500, statusText: 'Server Error' })))
    const err = await new ApiClient({ baseUrl: BASE }).get('/x').then(noError, (e: unknown) => e as ApiError)
    expect(err).toMatchObject({ status: 500, detail: 'oops' })
  })

  it('reports an unreachable server as status 0', async () => {
    server.use(http.get(`${BASE}/x`, () => HttpResponse.error()))
    const err = await new ApiClient({ baseUrl: BASE }).get('/x').then(noError, (e: unknown) => e as ApiError)
    expect(err).toMatchObject({ status: NETWORK_ERROR, detail: `Can't reach ${BASE}` })
  })

  it('refreshes once on a 401 and retries with the new token', async () => {
    let token = 'old'
    const seen: (string | null)[] = []
    server.use(
      http.get(`${BASE}/me`, ({ request }) => {
        seen.push(request.headers.get('authorization'))
        return request.headers.get('authorization') === 'Bearer new'
          ? HttpResponse.json({ ok: true })
          : HttpResponse.json({ detail: 'invalid token: expired' }, { status: 401 })
      }),
    )
    const onUnauthorized = vi.fn(async () => {
      token = 'new'
      return true
    })
    const api = new ApiClient({ baseUrl: BASE, getToken: () => token, onUnauthorized })
    await expect(api.get('/me')).resolves.toEqual({ ok: true })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(seen).toEqual(['Bearer old', 'Bearer new'])
  })

  it('retries only once: a second 401 reaches the caller', async () => {
    let calls = 0
    server.use(
      http.get(`${BASE}/me`, () => {
        calls++
        return HttpResponse.json({ detail: 'sign in required' }, { status: 401 })
      }),
    )
    const onUnauthorized = vi.fn(async () => true)
    const err = await new ApiClient({ baseUrl: BASE, getToken: () => 't', onUnauthorized }).get('/me').then(noError, (e: unknown) => e as ApiError)
    expect(err).toMatchObject({ status: 401, detail: 'sign in required' })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(calls).toBe(2)
  })

  it("doesn't retry when the refresh fails", async () => {
    let calls = 0
    server.use(
      http.get(`${BASE}/me`, () => {
        calls++
        return HttpResponse.json({ detail: 'sign in required' }, { status: 401 })
      }),
    )
    const err = await new ApiClient({ baseUrl: BASE, onUnauthorized: async () => false }).get('/me').then(noError, (e: unknown) => e as ApiError)
    expect(err.status).toBe(401)
    expect(calls).toBe(1)
  })

  it('downloads text with its headers (audit CSV cursor)', async () => {
    server.use(
      http.get(`${BASE}/audit`, ({ request }) => {
        expect(new URL(request.url).searchParams.get('format')).toBe('csv')
        return new HttpResponse('id,ts\n', { headers: { 'Content-Type': 'text/csv', 'X-Next-Before': 'aud_1' } })
      }),
    )
    const res = await new ApiClient({ baseUrl: BASE }).download('/audit', { format: 'csv' })
    expect(res.text).toBe('id,ts\n')
    expect(res.headers.get('X-Next-Before')).toBe('aud_1')
  })
})
