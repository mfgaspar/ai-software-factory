import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { ApiError, NETWORK_ERROR } from '@/api/client'
import { qk, useApiMutation, useApiQuery, useConn, useMe, noConn } from '@/api/queries'
import { abortableSleep, SseParser } from '@/api/sse'
import { railPath } from '@/features/foundation/ConsolidationDocuments'
import type {
  AnswerCardBody,
  HandoffChoice,
  HeaderState,
  SendSessionMessageBody,
  SessionDocument,
  SessionItem,
  SessionItemResult,
  SessionSummary,
  SessionView,
} from '@/api/types'

const enc = encodeURIComponent
const sessionPath = (repo: string) => `/repos/${enc(repo)}/session`
const sessionsPath = (repo: string) => `/repos/${enc(repo)}/sessions`

const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 15_000]

/** Items merged by seq: sorted, one per seq (an incoming item replaces the one it matches). */
export function mergeSessionItems(current: SessionItem[], incoming: SessionItem[]): SessionItem[] {
  if (!incoming.length) return current
  const bySeq = new Map(current.map((i) => [i.seq, i]))
  for (const item of incoming) bySeq.set(item.seq, item)
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq)
}

// ------------------------------------------------------------------ reading

/**
 * A refetched page of the same session, with the older items already loaded (by
 * `useOlderItems`) kept, and their `has_more`, and the items streamed in while it was in
 * flight (newer than its last item) kept too: the stream won't send those again.
 */
export function mergeRefetched(cached: SessionView | undefined, page: SessionView): SessionView {
  const first = page.items[0]?.seq
  const last = page.items.at(-1)?.seq
  if (!cached || cached.session.id !== page.session.id || first === undefined || last === undefined) return page
  const older = cached.items.filter((i) => i.seq < first)
  const newer = cached.items.filter((i) => i.seq > last)
  if (!older.length && !newer.length) return page
  return {
    ...page,
    items: [...older, ...page.items, ...newer],
    has_more: older.length ? cached.has_more : page.has_more,
  }
}

/** The repo's active session: its newest items and the header state. */
export function useSession(repo: string) {
  const { conn, enabled } = useConn()
  const qc = useQueryClient()
  return useQuery<SessionView>({
    queryKey: conn ? qk.session(conn.serverId, repo) : ['srv', null, 'session', repo],
    queryFn: async ({ signal }) => {
      if (!conn) return noConn()
      const page = await conn.api.get<SessionView>(sessionPath(repo), undefined, signal)
      return mergeRefetched(qc.getQueryData<SessionView>(qk.session(conn.serverId, repo)), page)
    },
    enabled: enabled && !!repo,
  })
}

/** Past sessions, newest first. */
export const useSessionHistory = (repo: string) =>
  useApiQuery<SessionSummary[]>((s) => qk.sessions(s, repo), sessionsPath(repo), { enabled: !!repo })

/** One past session's newest page (read-only). */
export const useArchivedSession = (repo: string, id: string | null | undefined) =>
  useApiQuery<SessionView>((s) => qk.sessions(s, repo, id ?? ''), `${sessionsPath(repo)}/${enc(id ?? '')}`, {
    enabled: !!repo && !!id,
  })

/** Load the page before the first item and add it to the cached session (`mutate()`). */
export function useOlderItems(repo: string) {
  const { conn } = useConn()
  const qc = useQueryClient()
  return useMutation<SessionView, Error, void>({
    meta: { errorTitle: "Couldn't load earlier messages" },
    mutationFn: async () => {
      if (!conn) return noConn()
      const first = qc.getQueryData<SessionView>(qk.session(conn.serverId, repo))?.items[0]
      if (!first) throw new Error('The session is not loaded')
      return conn.api.get<SessionView>(sessionPath(repo), { before_seq: first.seq })
    },
    onSuccess: (page) => {
      if (!conn) return
      qc.setQueryData<SessionView>(qk.session(conn.serverId, repo), (cur) =>
        cur ? { ...cur, items: mergeSessionItems(cur.items, page.items), has_more: page.has_more } : cur,
      )
    },
  })
}

/** Load the page before the first item of a past session into its cache (`mutate()`). */
export function useOlderArchivedItems(repo: string, id: string) {
  const { conn } = useConn()
  const qc = useQueryClient()
  return useMutation<SessionView, Error, void>({
    meta: { errorTitle: "Couldn't load earlier messages" },
    mutationFn: async () => {
      if (!conn) return noConn()
      const first = qc.getQueryData<SessionView>(qk.sessions(conn.serverId, repo, id))?.items[0]
      if (!first) throw new Error('The session is not loaded')
      return conn.api.get<SessionView>(`${sessionsPath(repo)}/${enc(id)}`, { before_seq: first.seq })
    },
    onSuccess: (page) => {
      if (!conn) return
      qc.setQueryData<SessionView>(qk.sessions(conn.serverId, repo, id), (cur) =>
        cur ? { ...cur, items: mergeSessionItems(cur.items, page.items), has_more: page.has_more } : cur,
      )
    },
  })
}

// ------------------------------------------------------------------ live

/**
 * Follow the active session live: `GET /repos/{repo}/session/stream` read with fetch (so the
 * bearer header goes along). `item_added` and `item_updated` are merged into the
 * `useSession` cache by seq, `state_changed` replaces its header state. After a drop it
 * reconnects (backing off) and refetches the session, so nothing missed is lost; when the
 * server ends the stream (its session was archived by New session or Restore, here or by a
 * teammate) the session is refetched before reconnecting. It starts once the session has
 * loaded, from the newest item and version the cache holds, and starts over when the session
 * id changes. A refusal (4xx, e.g. an expired sign-in) stops it: `stopped` says why.
 */
export function useSessionStream(repo: string): { live: boolean; stopped: string | null } {
  const { conn, enabled: connEnabled } = useConn()
  const qc = useQueryClient()
  const sessionId = useSession(repo).data?.session.id
  const [live, setLive] = useState(false)
  const [stopped, setStopped] = useState<string | null>(null)
  const api = conn?.api
  const serverId = conn?.serverId
  const active = connEnabled && !!repo && !!api && !!serverId && !!sessionId

  useEffect(() => {
    if (!active || !api || !serverId) return
    const key = qk.session(serverId, repo)
    const controller = new AbortController()
    const { signal } = controller
    let attempt = 0
    let connections = 0
    setStopped(null)

    const apply = (event: string, data: string) => {
      let parsed: unknown
      try {
        parsed = JSON.parse(data)
      } catch {
        return
      }
      if (!parsed || typeof parsed !== 'object') return
      if (event === 'item_added' || event === 'item_updated') {
        const item = parsed as SessionItem
        if (typeof item.seq !== 'number') return
        qc.setQueryData<SessionView>(key, (cur) => (cur ? { ...cur, items: mergeSessionItems(cur.items, [item]) } : cur))
      } else if (event === 'state_changed') {
        const state = (parsed as { state?: HeaderState }).state
        if (state) qc.setQueryData<SessionView>(key, (cur) => (cur ? { ...cur, state } : cur))
      }
    }

    const run = async () => {
      while (!signal.aborted) {
        let ended = false
        try {
          const cur = qc.getQueryData<SessionView>(key)
          const res = await api.fetchRaw('GET', `${sessionPath(repo)}/stream`, {
            query: { after_seq: cur?.items.at(-1)?.seq ?? 0, version: cur?.session.version },
            headers: { Accept: 'text/event-stream' },
            signal,
          })
          if (!res.body) throw new ApiError(NETWORK_ERROR, 'The session stream has no body')
          // What happened while it was away: reload (the first connection has the page already).
          if (connections++ > 0) void qc.invalidateQueries({ queryKey: key })
          setLive(true)
          const reader = res.body.getReader()
          const decoder = new TextDecoder()
          const parser = new SseParser()
          while (!signal.aborted) {
            const { value, done } = await reader.read()
            if (done) {
              ended = true
              break
            }
            attempt = 0
            for (const msg of parser.push(decoder.decode(value, { stream: true }))) apply(msg.event, msg.data)
          }
        } catch (err) {
          if (signal.aborted) return
          if (err instanceof ApiError && err.status !== NETWORK_ERROR && err.status < 500) {
            setLive(false)
            setStopped(err.message)
            return
          }
        }
        setLive(false)
        if (signal.aborted) return
        if (ended) {
          // The server ended it: its session may have been archived. Reload first: a new
          // session id starts this effect over, following the new active session.
          connections = 0
          try {
            await qc.refetchQueries({ queryKey: key, exact: true })
          } catch {
            // a failed reload is retried by the reconnect below
          }
          if (signal.aborted) return
        }
        await abortableSleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)], signal)
        attempt++
      }
    }
    void run()
    return () => {
      controller.abort()
      setLive(false)
    }
  }, [active, api, serverId, repo, sessionId, qc])

  return { live, stopped }
}

/**
 * Keep the documents rail current with what Fidelity Consolidation reports in the header's
 * `documents`: when a path appears or its state changes (updating → changed / added), reload
 * the document index (so an added document gets its row) and that document's working copy
 * (so its content and diff are not stale). `generation` names what the report belongs to (the
 * session, its latest chapter and finished run): when it moves on, every changed or added
 * document is reloaded too, since a later run may have rewritten one without its state
 * changing. The first report for a repo is the page's starting point and reloads nothing.
 */
export function useRefreshReportedDocuments(
  repo: string,
  documents: SessionDocument[] | undefined,
  generation: string | undefined,
) {
  const { conn } = useConn()
  const qc = useQueryClient()
  const seen = useRef<{ repo: string; generation: string | undefined; states: Map<string, string> } | null>(null)
  const serverId = conn?.serverId

  useEffect(() => {
    if (!documents || !serverId) return
    const previous = seen.current?.repo === repo ? seen.current : null
    seen.current = { repo, generation, states: new Map(documents.map((d) => [d.path, d.state])) }
    if (!previous) return
    const moved = previous.generation !== generation
    const changed = documents.filter(
      (d) => previous.states.get(d.path) !== d.state || (moved && (d.state === 'changed' || d.state === 'added')),
    )
    if (!changed.length) return
    void qc.invalidateQueries({ queryKey: qk.foundationDocuments(serverId, repo), exact: true })
    for (const d of changed) {
      void qc.invalidateQueries({ queryKey: qk.foundationDocument(serverId, repo, 'working', railPath(d.path)), exact: true })
    }
  }, [documents, generation, serverId, repo, qc])
}

// ------------------------------------------------------------------ writing

/** What every write refreshes: the thread and header (the stream usually got there first). */
const refresh = (s: string, repo: string) => [qk.session(s, repo)]
const refreshAll = (s: string, repo: string) => [qk.session(s, repo), qk.sessions(s, repo)]

/** Say something; queued (not refused) while Compose is busy. */
export const useSendMessage = (repo: string) =>
  useApiMutation(
    (api, body: SendSessionMessageBody) =>
      api.post<SessionItemResult>(`${sessionPath(repo)}/messages`, { text: body.text, attachments: body.attachments ?? [] }),
    { errorTitle: "Couldn't send the message", invalidate: (s) => refresh(s, repo) },
  )

/**
 * Shows what the person just sent in the thread at once, before the server has answered
 * (uploads and the request take a moment). `show` adds it, last in the thread; `settle`
 * removes it and puts the server's own item in its place (none when sending failed).
 */
export function useOptimisticMessage(repo: string) {
  const { conn } = useConn()
  const qc = useQueryClient()
  const me = useMe().data
  const counter = useRef(0)
  const update = (change: (view: SessionView) => SessionView) => {
    if (!conn) return
    qc.setQueryData<SessionView>(qk.session(conn.serverId, repo), (view) => (view ? change(view) : view))
  }
  return {
    show(text: string, attachments: string[]): string {
      const id = `pending-${++counter.current}`
      update((view) => ({
        ...view,
        items: [
          ...view.items,
          {
            id,
            seq: Number.MAX_SAFE_INTEGER,
            chapter: view.items.at(-1)?.chapter ?? 0,
            at: new Date().toISOString(),
            by: me?.name ?? null,
            run_id: null,
            kind: 'message',
            payload: { text, attachments, delivery: 'sent', actor_id: me?.id },
          },
        ],
      }))
      return id
    },
    settle(id: string, item?: SessionItem) {
      update((view) => ({
        ...view,
        items: mergeSessionItems(
          view.items.filter((i) => i.id !== id),
          item ? [item] : [],
        ),
      }))
    },
  }
}

/** Take a queued message back (by item id). */
export const useCancelMessage = (repo: string) =>
  useApiMutation(
    (api, itemId: string) => api.delete<SessionItemResult>(`${sessionPath(repo)}/messages/${enc(itemId)}`),
    { errorTitle: "Couldn't cancel the message", invalidate: (s) => refresh(s, repo) },
  )

/** Deliver the queued messages now (by the item id of one of them). */
export const useSendNow = (repo: string) =>
  useApiMutation(
    (api, itemId: string) => api.post<SessionItemResult>(`${sessionPath(repo)}/messages/${enc(itemId)}/send`),
    { errorTitle: "Couldn't send now", invalidate: (s) => refresh(s, repo) },
  )

/** Answer a question card. */
export const useAnswerCard = (repo: string) =>
  useApiMutation(
    (api, v: { itemId: string } & AnswerCardBody) =>
      api.post<SessionItemResult & { resumed_run: string | null }>(
        `${sessionPath(repo)}/questions/${enc(v.itemId)}/answer`,
        { values: v.values, other: v.other ?? null },
      ),
    {
      errorTitle: "Couldn't send the answer",
      // the card shows its answer at once, not after the refetch
      onData: (qc, s, data) =>
        qc.setQueryData<SessionView>(qk.session(s, repo), (cur) =>
          cur ? { ...cur, items: mergeSessionItems(cur.items, [data.item]) } : cur,
        ),
      invalidate: (s) => refresh(s, repo),
    },
  )

/** Decide the handoff card: start Fidelity Consolidation, or keep talking. */
export const useDecideHandoff = (repo: string) =>
  useApiMutation(
    (api, v: { itemId: string; choice: HandoffChoice }) =>
      api.post<SessionItemResult & { run_id: string }>(`${sessionPath(repo)}/handoff/${enc(v.itemId)}`, {
        choice: v.choice,
      }),
    { errorTitle: "Couldn't record the decision", invalidate: (s) => refresh(s, repo) },
  )

/** Stop the working run (it pauses, nothing is discarded). */
export const useStopSession = (repo: string) =>
  useApiMutation((api, _: void) => api.post<unknown>(`${sessionPath(repo)}/stop`), {
    errorTitle: "Couldn't stop",
    invalidate: (s) => refresh(s, repo),
  })

/** Archive this session and start an empty one. */
export const useNewSession = (repo: string) =>
  useApiMutation((api, _: void) => api.post<SessionView>(`${sessionPath(repo)}/new`), {
    errorTitle: "Couldn't start a new session",
    invalidate: (s) => refreshAll(s, repo),
  })

/** Rerun a failed run (by run id) from the step that failed. */
export const useRetryRun = (repo: string) =>
  useApiMutation((api, runId: string) => api.post<unknown>(`${sessionPath(repo)}/retry/${enc(runId)}`), {
    errorTitle: "Couldn't retry",
    invalidate: (s) => refresh(s, repo),
  })

/** Make an archived session (by id) the active one again. */
export const useRestoreSession = (repo: string) =>
  useApiMutation((api, id: string) => api.post<SessionView>(`${sessionsPath(repo)}/${enc(id)}/restore`), {
    errorTitle: "Couldn't restore the session",
    invalidate: (s) => refreshAll(s, repo),
  })
