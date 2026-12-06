import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Providers } from '@/app/Providers'
import { createQueryClient, qk, useConn } from '@/api/queries'
import { ServerStore } from '@/api/servers'
import type { HeaderState, SessionDocument, SessionItem, SessionView } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { memoryPlatform } from '@/test/memoryPlatform'
import { demoServer } from '@/test/render'
import {
  mergeRefetched,
  mergeSessionItems,
  useAnswerCard,
  useArchivedSession,
  useCancelMessage,
  useDecideHandoff,
  useNewSession,
  useOlderItems,
  useRefreshReportedDocuments,
  useRestoreSession,
  useRetryRun,
  useSendMessage,
  useSendNow,
  useSession,
  useSessionHistory,
  useSessionStream,
  useStopSession,
} from '../api'

const REPO = 'billing-engine-v2'

function setup() {
  const store = new ServerStore({ platform: memoryPlatform({ servers: [demoServer], activeId: demoServer.id }) })
  void store.init()
  const queryClient = createQueryClient({ test: true })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Providers queryClient={queryClient} store={store}>
      {children}
    </Providers>
  )
  return { wrapper, queryClient }
}

const view = fixtures.session as SessionView
const sse = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
const stream = (...parts: string[]) => new HttpResponse(parts.join(''), { headers: { 'Content-Type': 'text/event-stream' } })
/** A stream that sends ``parts`` and stays open (the server has not ended it). */
const openStream = (...parts: string[]) =>
  new HttpResponse(
    new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode(parts.join(''))) }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
const message = (seq: number, text: string): SessionItem => ({
  id: `itm_${seq}`,
  seq,
  chapter: 1,
  kind: 'message',
  at: '2026-12-06T09:01:00Z',
  by: 'Ana Demo',
  run_id: null,
  payload: { text, attachments: [], delivery: 'queued' },
})

function useBoth() {
  const session = useSession(REPO)
  const live = useSessionStream(REPO)
  return { session, live }
}

describe('useSession', () => {
  it('loads the active session page', async () => {
    const { wrapper } = setup()
    const { result } = renderHook(() => useSession(REPO), { wrapper })
    await waitFor(() => expect(result.current.data).toBeDefined())
    expect(result.current.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4])
    expect(result.current.data?.state.state).toBe('waiting_for_you')
  })
})

describe('mergeSessionItems', () => {
  it('inserts sorted and replaces the same seq', () => {
    const merged = mergeSessionItems([message(1, 'a'), message(3, 'c')], [message(2, 'b'), message(3, 'C')])
    expect(merged.map((i) => i.seq)).toEqual([1, 2, 3])
    expect(merged[2].payload).toMatchObject({ text: 'C' })
  })
})

describe('useSessionStream', () => {
  it('merges streamed items in seq order', async () => {
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session/stream`, () =>
        stream(sse('item_added', message(7, 'seven')), sse('item_added', message(5, 'five')), sse('item_added', message(5, 'five'))),
      ),
    )
    const { wrapper } = setup()
    const { result } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(result.current.session.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4, 5, 7]))
  })

  it('updates an item in place on item_updated and applies state_changed', async () => {
    const answered = {
      ...view.items[3],
      payload: { ...view.items[3].payload, answer: { values: ['Finance'], other: null, by: 'Ana Demo', at: '2026-12-06T09:02:00Z' } },
    }
    const state: HeaderState = { ...view.state, state: 'working', activity_label: 'Discussing the design' }
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session/stream`, () => openStream(sse('item_updated', answered), sse('state_changed', { state }))),
    )
    const { wrapper } = setup()
    const { result } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(result.current.session.data?.state.state).toBe('working'))
    const items = result.current.session.data!.items
    expect(items.map((i) => i.seq)).toEqual([1, 2, 3, 4])
    expect(items[3].payload).toMatchObject({ answer: { values: ['Finance'] } })
    expect(result.current.session.data?.state.activity_label).toBe('Discussing the design')
  })

  it('refetches before reconnecting when the server ends the stream', async () => {
    const order: string[] = []
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session`, () => {
        order.push('load')
        return HttpResponse.json(view)
      }),
      http.get(`${DEMO_URL}/repos/:repo/session/stream`, ({ request }) => {
        order.push(`stream:${new URL(request.url).searchParams.get('after_seq')}`)
        return stream() // the server ends it at once (as when its session is archived)
      }),
    )
    const { wrapper } = setup()
    const { result } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(order.filter((o) => o.startsWith('stream')).length).toBeGreaterThanOrEqual(2), { timeout: 4000 })
    expect(order.slice(0, 4)).toEqual(['load', 'stream:4', 'load', 'stream:4'])
    expect(result.current.session.data).toBeDefined()
  })

  it('follows the new session when New session or Restore changes it', async () => {
    const fresh: SessionView = { ...view, session: { ...view.session, id: 'ses_new', version: 1 }, items: [message(1, 'new start')] }
    let active = view
    const asked: (string | null)[] = []
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session`, () => HttpResponse.json(active)),
      http.get(`${DEMO_URL}/repos/:repo/session/stream`, ({ request }) => {
        asked.push(new URL(request.url).searchParams.get('after_seq'))
        if (active === view) {
          active = fresh // archived meanwhile, by a teammate: this stream ends
          return stream()
        }
        return stream(sse('item_added', message(2, 'live in the new one')))
      }),
    )
    const { wrapper } = setup()
    const { result } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(result.current.session.data?.session.id).toBe('ses_new'))
    await waitFor(() => expect(result.current.session.data?.items.map((i) => i.seq)).toEqual([1, 2]), { timeout: 4000 })
    expect(result.current.session.data?.items[0].payload).toMatchObject({ text: 'new start' })
    expect(asked[0]).toBe('4')
    expect(asked).toContain('1') // the new session's stream starts from its own newest item
  })

  it('says why when the server refuses the stream', async () => {
    let streams = 0
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session/stream`, () => {
        streams++
        return HttpResponse.json({ detail: 'Sign in again' }, { status: 401 })
      }),
    )
    const { wrapper } = setup()
    const { result } = renderHook(useBoth, { wrapper })
    await waitFor(() => expect(result.current.live.stopped).toBe('Sign in again'))
    expect(result.current.live.live).toBe(false)
    expect(streams).toBeLessThanOrEqual(2) // the client's own sign-in retry, then it stops
  })
})

describe('mergeRefetched', () => {
  it('keeps items streamed in while the refetch was in flight', () => {
    const page: SessionView = { ...view, items: [message(3, 'c'), message(4, 'd')], has_more: true }
    const cached: SessionView = { ...view, items: [message(1, 'a'), message(3, 'c'), message(4, 'd'), message(5, 'streamed')], has_more: false }
    const merged = mergeRefetched(cached, page)
    expect(merged.items.map((i) => i.seq)).toEqual([1, 3, 4, 5])
    expect(merged.has_more).toBe(false)
    const other = { ...page, session: { ...page.session, id: 'ses_other' } }
    expect(mergeRefetched(cached, other)).toBe(other)
  })
})

describe('older items survive a refetch', () => {
  const older = { ...view, items: [message(1, 'one')], has_more: false }
  const newest = { ...view, items: view.items.slice(1), has_more: true }
  const handlers = () =>
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session`, ({ request }) =>
        HttpResponse.json(new URL(request.url).searchParams.get('before_seq') ? older : newest),
      ),
      http.post(`${DEMO_URL}/repos/:repo/session/messages`, () => HttpResponse.json({ item: message(5, 'x') })),
    )

  it('after a write', async () => {
    handlers()
    const { wrapper } = setup()
    const { result } = renderHook(() => ({ s: useSession(REPO), o: useOlderItems(REPO), w: useSendMessage(REPO) }), { wrapper })
    await waitFor(() => expect(result.current.s.data?.has_more).toBe(true))
    await act(async () => {
      await result.current.o.mutateAsync()
    })
    await waitFor(() => expect(result.current.s.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4]))
    const before = result.current.s.dataUpdatedAt
    await act(async () => {
      await result.current.w.mutateAsync({ text: 'x' })
    })
    await waitFor(() => expect(result.current.s.dataUpdatedAt).toBeGreaterThan(before))
    expect(result.current.s.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4])
    expect(result.current.s.data?.has_more).toBe(false)
  })

  it('after the stream reconnects', async () => {
    handlers()
    let streams = 0
    server.use(http.get(`${DEMO_URL}/repos/:repo/session/stream`, () => (streams++, stream())))
    const { wrapper } = setup()
    const { result } = renderHook(() => ({ s: useSession(REPO), o: useOlderItems(REPO), l: useSessionStream(REPO) }), { wrapper })
    await waitFor(() => expect(result.current.s.data?.has_more).toBe(true))
    await act(async () => {
      await result.current.o.mutateAsync()
    })
    await waitFor(() => expect(streams).toBeGreaterThanOrEqual(2), { timeout: 4000 })
    await waitFor(() => expect(result.current.s.isFetching).toBe(false))
    expect(result.current.s.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4])
    expect(result.current.s.data?.has_more).toBe(false)
  })
})

describe('reading', () => {
  it('pages in older items before the first one', async () => {
    const older = { ...view, items: [message(1, 'one')], has_more: false }
    let before: string | null = null
    server.use(
      http.get(`${DEMO_URL}/repos/:repo/session`, ({ request }) => {
        before = new URL(request.url).searchParams.get('before_seq')
        return HttpResponse.json(before ? older : { ...view, items: view.items.slice(1), has_more: true })
      }),
    )
    const { wrapper } = setup()
    const { result } = renderHook(() => ({ s: useSession(REPO), o: useOlderItems(REPO) }), { wrapper })
    await waitFor(() => expect(result.current.s.data?.has_more).toBe(true))
    await act(async () => {
      await result.current.o.mutateAsync()
    })
    expect(before).toBe('2')
    await waitFor(() => expect(result.current.s.data?.items.map((i) => i.seq)).toEqual([1, 2, 3, 4]))
    expect(result.current.s.data?.has_more).toBe(false)
  })

  it('lists past sessions and reads an archived one', async () => {
    const { wrapper } = setup()
    const { result } = renderHook(() => ({ h: useSessionHistory(REPO), a: useArchivedSession(REPO, 'ses_old') }), { wrapper })
    await waitFor(() => expect(result.current.h.data).toHaveLength(1))
    await waitFor(() => expect(result.current.a.data?.session.id).toBe('ses_old'))
  })
})

describe('writes', () => {
  it('sends to the exact routes and bodies', async () => {
    const calls: string[] = []
    const rec = (method: string) => async ({ request }: { request: Request }) => {
      const url = new URL(request.url)
      const text = await request.text()
      calls.push(`${method} ${url.pathname} ${text}`)
      return HttpResponse.json({ item: view.items[1], session: view.session, items: [], has_more: false, state: view.state })
    }
    server.use(
      http.post(`${DEMO_URL}/repos/:repo/session/messages`, rec('POST')),
      http.delete(`${DEMO_URL}/repos/:repo/session/messages/:id`, rec('DELETE')),
      http.post(`${DEMO_URL}/repos/:repo/session/messages/:id/send`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/session/questions/:id/answer`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/session/handoff/:id`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/session/stop`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/session/new`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/session/retry/:run`, rec('POST')),
      http.post(`${DEMO_URL}/repos/:repo/sessions/:id/restore`, rec('POST')),
    )
    const { wrapper } = setup()
    const { result } = renderHook(
      () => ({
        loaded: useSession(REPO),
        send: useSendMessage(REPO),
        cancel: useCancelMessage(REPO),
        now: useSendNow(REPO),
        answer: useAnswerCard(REPO),
        decide: useDecideHandoff(REPO),
        stop: useStopSession(REPO),
        fresh: useNewSession(REPO),
        retry: useRetryRun(REPO),
        restore: useRestoreSession(REPO),
      }),
      { wrapper },
    )
    await waitFor(() => expect(result.current.loaded.data).toBeDefined())
    await act(async () => {
      await result.current.send.mutateAsync({ text: 'hi', attachments: ['a.md'] })
      await result.current.cancel.mutateAsync('itm_9')
      await result.current.now.mutateAsync('itm_9')
      await result.current.answer.mutateAsync({ itemId: 'itm_4', values: ['Finance'], other: null })
      await result.current.decide.mutateAsync({ itemId: 'itm_5', choice: 'start' })
      await result.current.stop.mutateAsync()
      await result.current.fresh.mutateAsync()
      await result.current.retry.mutateAsync('run_f1')
      await result.current.restore.mutateAsync('ses_old')
    })
    const base = `/repos/${REPO}`
    expect(calls).toEqual([
      `POST ${base}/session/messages {"text":"hi","attachments":["a.md"]}`,
      `DELETE ${base}/session/messages/itm_9 `,
      `POST ${base}/session/messages/itm_9/send {}`,
      `POST ${base}/session/questions/itm_4/answer {"values":["Finance"],"other":null}`,
      `POST ${base}/session/handoff/itm_5 {"choice":"start"}`,
      `POST ${base}/session/stop {}`,
      `POST ${base}/session/new {}`,
      `POST ${base}/session/retry/run_f1 {}`,
      `POST ${base}/sessions/ses_old/restore {}`,
    ])
  })

  it('has session keys under the repo', () => {
    expect(qk.session('s', REPO).slice(0, 4)).toEqual(['srv', 's', 'repo', REPO])
    expect(qk.sessions('s', REPO, 'x')).toEqual(['srv', 's', 'repo', REPO, 'sessions', 'x'])
  })
})

describe('useRefreshReportedDocuments', () => {
  type Props = { repo: string; documents: SessionDocument[]; generation: string }
  const reported = (state: string): SessionDocument[] => [{ path: '.consolidation/goal/problem.md', state }]

  function setupRefresh(initial: Props) {
    const { wrapper, queryClient } = setup()
    const reloaded: unknown[] = []
    vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(async (filters) => {
      reloaded.push(filters?.queryKey)
    })
    const hook = renderHook(
      (props: Props) => {
        const ready = !!useConn().conn
        useRefreshReportedDocuments(props.repo, props.documents, props.generation)
        return ready
      },
      { wrapper, initialProps: initial },
    )
    return { ...hook, reloaded }
  }

  const index = (repo: string) => qk.foundationDocuments(demoServer.id, repo)
  const working = (repo: string) => qk.foundationDocument(demoServer.id, repo, 'working', 'goal/problem.md')

  it('reloads a changed document when a later run finishes, though its state did not change', async () => {
    const { result, rerender, reloaded } = setupRefresh({ repo: REPO, documents: reported('changed'), generation: 'ses:ch2:close1' })
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ repo: REPO, documents: reported('changed'), generation: 'ses:ch2:close1' })
    expect(reloaded).toEqual([])
    rerender({ repo: REPO, documents: reported('changed'), generation: 'ses:ch2:close2' })
    expect(reloaded).toEqual([index(REPO), working(REPO)])
  })

  it('starts over for another repo instead of comparing it with the last one', async () => {
    const { result, rerender, reloaded } = setupRefresh({ repo: REPO, documents: reported('updating'), generation: 'ses:ch2:' })
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ repo: 'other-repo', documents: reported('added'), generation: 'ses2:ch1:' })
    expect(reloaded).toEqual([])
    rerender({ repo: 'other-repo', documents: reported('changed'), generation: 'ses2:ch1:' })
    expect(reloaded).toEqual([index('other-repo'), working('other-repo')])
  })
})
