import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Providers } from '@/app/Providers'
import { createQueryClient } from '@/api/queries'
import { ServerStore } from '@/api/servers'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { memoryPlatform } from '@/test/memoryPlatform'
import { demoServer } from '@/test/render'
import { abortableSleep, mergeEvents, parseSse, SseParser, toRunEvent, useRunEvents } from '../sse'
import type { RunEvent } from '../types'

describe('SSE parser', () => {
  it('parses the demo server sample (complete messages only)', () => {
    const msgs = parseSse(fixtures.sseSample)
    expect(msgs.map((m) => m.id)).toEqual(['1', '2', '3', '4', '5', '6', '7'])
    expect(msgs.map((m) => m.event)).toEqual([
      'run_created',
      'run_started',
      'step_started',
      'hook_started',
      'hook_finished',
      'engine_started',
      'engine_event',
    ])
    const e = toRunEvent(msgs[6])
    expect(e).toMatchObject({ seq: 7, type: 'engine_event', event: { kind: 'message' } })
  })

  it('gives the same messages however the text is chunked (CRLF too)', () => {
    const text = fixtures.sseSample.replace(/\n/g, '\r\n')
    const parser = new SseParser()
    const out = []
    for (let i = 0; i < text.length; i += 7) out.push(...parser.push(text.slice(i, i + 7)))
    expect(out).toEqual(parseSse(fixtures.sseSample))
  })

  it('joins multi-line data, skips comments, defaults the event name', () => {
    expect(parseSse(': keep-alive\n\ndata: a\ndata: b\n\nevent: end\ndata: {"status":"completed"}\n\n')).toEqual([
      { id: undefined, event: 'message', data: 'a\nb' },
      { id: undefined, event: 'end', data: '{"status":"completed"}' },
    ])
  })

  it('merges events by seq without duplicates', () => {
    const ev = (seq: number) => ({ seq, type: 'run_paused', ts: '', run_id: 'r', step_id: null, reason: null }) as RunEvent
    expect(mergeEvents([ev(1), ev(2)], [ev(2), ev(3)]).map((e) => e.seq)).toEqual([1, 2, 3])
    expect(mergeEvents([ev(1)], [ev(2)]).map((e) => e.seq)).toEqual([1, 2])
  })
})

describe('abortableSleep', () => {
  it('removes its abort listener when the timeout fires', async () => {
    vi.useFakeTimers()
    try {
      const c = new AbortController()
      const add = vi.spyOn(c.signal, 'addEventListener')
      const remove = vi.spyOn(c.signal, 'removeEventListener')
      const done = abortableSleep(1000, c.signal)
      vi.advanceTimersByTime(1000)
      await done
      expect(add).toHaveBeenCalledWith('abort', expect.any(Function), { once: true })
      expect(remove).toHaveBeenCalledWith('abort', add.mock.calls[0][1])
    } finally {
      vi.useRealTimers()
    }
  })

  it('ends early on abort', async () => {
    const c = new AbortController()
    const done = abortableSleep(60_000, c.signal)
    c.abort()
    await expect(done).resolves.toBeUndefined()
  })
})

describe('useRunEvents', () => {
  function wrapper() {
    const store = new ServerStore({ platform: memoryPlatform({ servers: [demoServer], activeId: demoServer.id }) })
    void store.init()
    return ({ children }: { children: ReactNode }) => (
      <Providers queryClient={createQueryClient({ test: true })} store={store}>
        {children}
      </Providers>
    )
  }

  it('streams the events, stops at end and reports the status', async () => {
    server.use(
      http.get(`${DEMO_URL}/runs/:run/events`, () =>
        new HttpResponse(`${fixtures.sseSample}\n\nevent: end\ndata: {"run_id": "r", "status": "paused"}\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        }),
      ),
    )
    const { result } = renderHook(() => useRunEvents('run_1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.ended).toBe(true))
    expect(result.current.events.map((e) => e.seq)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(result.current.endStatus).toBe('paused')
    expect(result.current.live).toBe(false)
  })

  it('reconnects after a drop with Last-Event-ID and dedupes', async () => {
    const lastIds: (string | null)[] = []
    server.use(
      http.get(`${DEMO_URL}/runs/:run/events`, ({ request }) => {
        const last = request.headers.get('last-event-id')
        lastIds.push(last)
        // First connection: the sample, then the stream drops (no end). Second: replay a
        // duplicate, then end.
        const body = last
          ? `id: 7\nevent: engine_event\ndata: ${JSON.stringify(toRunEvent(parseSse(fixtures.sseSample)[6]))}\n\nevent: end\ndata: {"status":"completed"}\n\n`
          : fixtures.sseSample
        return new HttpResponse(body, { headers: { 'Content-Type': 'text/event-stream' } })
      }),
    )
    const { result } = renderHook(() => useRunEvents('run_1'), { wrapper: wrapper() })
    await waitFor(() => expect(result.current.ended).toBe(true), { timeout: 3000 })
    expect(lastIds).toEqual([null, '7'])
    expect(result.current.events).toHaveLength(7)
    expect(result.current.endStatus).toBe('completed')
  })

  it('does nothing when disabled', async () => {
    const { result } = renderHook(() => useRunEvents('run_1', { enabled: false }), { wrapper: wrapper() })
    await act(async () => {})
    expect(result.current.events).toEqual([])
    expect(result.current.live).toBe(false)
  })
})
