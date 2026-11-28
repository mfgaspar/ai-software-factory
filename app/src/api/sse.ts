import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, NETWORK_ERROR } from './client'
import { useConn } from './queries'
import type { RunEvent, RunStatus } from './types'

/** One Server-Sent Events message. */
export interface SseMessage {
  id?: string
  /** `message` when the server named none. */
  event: string
  data: string
}

/**
 * Incremental SSE parser (the WHATWG event-stream format): feed it text chunks as they
 * arrive, get back the messages completed by a blank line. Comment lines (`: keep-alive`)
 * are skipped.
 */
export class SseParser {
  private buffer = ''
  private id: string | undefined
  private event = ''
  private data: string[] = []

  push(chunk: string): SseMessage[] {
    this.buffer += chunk
    const out: SseMessage[] = []
    // A trailing CR may be the first half of a CRLF split across chunks: hold it back.
    const heldCr = this.buffer.endsWith('\r')
    const text = heldCr ? this.buffer.slice(0, -1) : this.buffer
    // Split on CRLF, CR or LF; keep the last (possibly partial) line in the buffer.
    const lines = text.split(/\r\n|\r|\n/)
    this.buffer = (lines.pop() ?? '') + (heldCr ? '\r' : '')
    for (const line of lines) {
      const msg = this.line(line)
      if (msg) out.push(msg)
    }
    return out
  }

  /** End of stream: a message without its closing blank line is dropped, as the spec says. */
  reset() {
    this.buffer = ''
    this.id = undefined
    this.event = ''
    this.data = []
  }

  private line(line: string): SseMessage | null {
    if (line === '') {
      // The spec: a message with no data lines is dropped (its event name too).
      if (!this.data.length) {
        this.event = ''
        return null
      }
      const msg: SseMessage = { id: this.id, event: this.event || 'message', data: this.data.join('\n') }
      this.event = ''
      this.data = []
      return msg
    }
    if (line.startsWith(':')) return null
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    switch (field) {
      case 'id':
        if (!value.includes('\0')) this.id = value
        break
      case 'event':
        this.event = value
        break
      case 'data':
        this.data.push(value)
        break
      default:
        break // retry and unknown fields: ignored
    }
    return null
  }
}

/** Parse a whole SSE text (tests, fixtures): the complete messages in it. */
export function parseSse(text: string): SseMessage[] {
  return new SseParser().push(text)
}

/** The run event inside a message, or null for `end` and anything that isn't JSON. */
export function toRunEvent(msg: SseMessage): RunEvent | null {
  if (msg.event === 'end') return null
  try {
    const parsed = JSON.parse(msg.data) as RunEvent
    return parsed && typeof parsed === 'object' && typeof parsed.seq === 'number' ? parsed : null
  } catch {
    return null
  }
}

export interface RunEventsState {
  /** Every event received, by seq, without duplicates. */
  events: RunEvent[]
  /** The stream is connected right now. */
  live: boolean
  /** The server sent `end` (the run completed, paused, failed or was aborted). */
  ended: boolean
  /** The run's status from the `end` message. */
  endStatus: RunStatus | null
  /** Why the stream stopped for good (not a reconnectable drop). */
  error: string | null
  /** Connect again from the last event (after a resume, the server streams the new part). */
  reconnect: () => void
}

const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000]

/** Merge new events into a sorted, deduplicated list. */
export function mergeEvents(current: RunEvent[], incoming: RunEvent[]): RunEvent[] {
  if (!incoming.length) return current
  const last = current.length ? current[current.length - 1].seq : 0
  if (incoming.every((e, i) => e.seq > last && (i === 0 || e.seq > incoming[i - 1].seq))) {
    return [...current, ...incoming]
  }
  const bySeq = new Map(current.map((e) => [e.seq, e]))
  for (const e of incoming) bySeq.set(e.seq, e)
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq)
}

/** Wait `ms`, or less when `signal` aborts; the abort listener goes once either happens. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) return resolve()
    const onAbort = () => {
      clearTimeout(t)
      resolve()
    }
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Follow a run's event log live: `GET /runs/{run}/events?stream=true` read with fetch (so the
 * bearer header goes along; EventSource can't send it). Replays from the start, then streams;
 * after a network drop it reconnects with `Last-Event-ID` (backing off), and it stops at the
 * server's `end` message.
 */
export function useRunEvents(runId: string | null | undefined, opts: { enabled?: boolean } = {}): RunEventsState {
  const { conn, enabled: connEnabled } = useConn()
  const enabled = (opts.enabled ?? true) && connEnabled && !!runId && !!conn
  const [events, setEvents] = useState<RunEvent[]>([])
  const [live, setLive] = useState(false)
  const [ended, setEnded] = useState(false)
  const [endStatus, setEndStatus] = useState<RunStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [generation, setGeneration] = useState(0)
  const lastSeq = useRef(0)
  const api = conn?.api
  const serverId = conn?.serverId

  // A new run (or server) starts from nothing.
  useEffect(() => {
    lastSeq.current = 0
    setEvents([])
    setEnded(false)
    setEndStatus(null)
    setError(null)
  }, [runId, serverId])

  useEffect(() => {
    if (!enabled || !api || !runId) return
    const controller = new AbortController()
    const { signal } = controller
    let attempt = 0
    setEnded(false)
    setError(null)

    const sleep = (ms: number) => abortableSleep(ms, signal)

    const run = async () => {
      while (!signal.aborted) {
        let finished = false
        try {
          const headers: Record<string, string> = { Accept: 'text/event-stream' }
          if (lastSeq.current > 0) headers['Last-Event-ID'] = String(lastSeq.current)
          const res = await api.fetchRaw('GET', `/runs/${encodeURIComponent(runId)}/events`, {
            query: { stream: true },
            headers,
            signal,
          })
          if (!res.body) throw new ApiError(NETWORK_ERROR, 'The event stream has no body')
          setLive(true)
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          const parser = new SseParser()
          while (!signal.aborted) {
            const { value, done } = await reader.read()
            if (done) break
            const batch: RunEvent[] = []
            for (const msg of parser.push(decoder.decode(value, { stream: true }))) {
              if (msg.event === 'end') {
                try {
                  const end = JSON.parse(msg.data) as { status?: RunStatus }
                  setEndStatus(end.status ?? null)
                } catch {
                  setEndStatus(null)
                }
                finished = true
                continue
              }
              const e = toRunEvent(msg)
              if (e && e.seq > lastSeq.current) {
                batch.push(e)
                lastSeq.current = e.seq
              }
            }
            if (batch.length) {
              attempt = 0
              setEvents((cur) => mergeEvents(cur, batch))
            }
            if (finished) {
              // Don't wait: some streams never settle a cancel.
              void reader.cancel().catch(() => {})
              break
            }
          }
        } catch (err) {
          if (signal.aborted) return
          if (err instanceof ApiError && err.status !== NETWORK_ERROR && err.status < 500) {
            setLive(false)
            setError(err.detail)
            return
          }
        }
        setLive(false)
        if (finished) {
          setEnded(true)
          return
        }
        if (signal.aborted) return
        await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)])
        attempt++
      }
    }
    void run()
    return () => {
      controller.abort()
      setLive(false)
    }
  }, [enabled, api, runId, generation])

  const reconnect = useCallback(() => setGeneration((g) => g + 1), [])

  return { events, live, ended, endStatus, error, reconnect }
}
