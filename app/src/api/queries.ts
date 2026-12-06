import {
  MutationCache,
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import { platform } from '@/platform'
import { toast } from '@/ui'
import { ApiError, errorMessage, type ApiClient } from './client'
import { useActiveServer } from './ServersProvider'
import type {
  AbortBody,
  AddRepoBody,
  AuditFilters,
  AuditPage,
  Backlog,
  BacklogProvider,
  BacklogProviderInfo,
  BrainstormMessage,
  BrainstormStatus,
  Changes,
  ClarityAnswersBody,
  ClarityAnswersResult,
  ClarityMergeResult,
  ClarityQuestion,
  ClarityStatus,
  CostFilters,
  Costs,
  CreatedWorkItem,
  Dashboard,
  DateWindow,
  EditWorkItemBody,
  EventsPage,
  FoundationDocumentContent,
  FoundationDocumentIndex,
  FoundationHistory,
  FoundationRun,
  GateBody,
  Health,
  ImportBody,
  Me,
  Member,
  NewWorkItemBody,
  RemoveRepoResult,
  Repo,
  RepoSettings,
  RepoSettingsBody,
  ResumeBody,
  RunBrief,
  RunDetail,
  RunEvent,
  RunListItem,
  RunStatus,
  SendBrainstormBody,
  SentBrainstormMessage,
  ServerInfo,
  ServerSettings,
  ServerSettingsBody,
  SetMemberArgs,
  StartBrainstormBody,
  StartBuildBody,
  StartClarityBody,
  StartedRun,
  StepRecord,
  Trace,
  User,
  Workflow,
  WorkflowSummary,
  FileContent,
  ItemFiles,
  ProjectDocuments,
  ResetBrainstormBody,
  RestoreBrainstormBody,
  UploadedDocuments,
  WorkItem,
  WorkItemDetail,
  WorkItemFilters,
} from './types'

// ------------------------------------------------------------------ client

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** Toast title when the mutation fails (default "That didn't work"). */
      errorTitle?: string
      /** Don't toast: the screen shows the error itself. */
      silent?: boolean
    }
  }
}

/** Refetch every 5 s while the page is visible (dashboard, items, item, run). */
export const LIVE_INTERVAL = 5_000

export function createQueryClient({ test = false }: { test?: boolean } = {}) {
  return new QueryClient({
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => {
        if (mutation.meta?.silent) return
        toast({ variant: 'error', title: mutation.meta?.errorTitle ?? "That didn't work", description: errorMessage(error) })
      },
    }),
    defaultOptions: {
      queries: {
        retry: test
          ? false
          : (count, error) => {
              // Don't retry what retrying can't fix.
              if (error instanceof ApiError && [400, 401, 403, 404, 409, 422].includes(error.status)) return false
              return count < 2
            },
        staleTime: 2_000,
        refetchOnWindowFocus: !test,
      },
      mutations: { retry: false },
    },
  })
}

// ------------------------------------------------------------------ keys

const enc = encodeURIComponent

/**
 * Query keys, all namespaced by server id so switching servers switches every query.
 * Prefixes are keys too: invalidating `qk.repo(s, r)` refreshes everything of that repo.
 */
export const qk = {
  server: (s: string) => ['srv', s] as const,
  info: (s: string) => ['srv', s, 'info'] as const,
  me: (s: string) => ['srv', s, 'me'] as const,
  health: (s: string) => ['srv', s, 'health'] as const,
  repos: (s: string) => ['srv', s, 'repos'] as const,
  repo: (s: string, repo: string) => ['srv', s, 'repo', repo] as const,
  dashboards: (s: string) => ['srv', s, 'dashboard'] as const,
  /** repo null: the server-wide dashboard. */
  dashboard: (s: string, repo: string | null, w: DateWindow = {}) =>
    ['srv', s, 'dashboard', repo ?? '*', w.since ?? null, w.until ?? null] as const,
  items: (s: string, repo: string) => ['srv', s, 'repo', repo, 'items'] as const,
  itemList: (s: string, repo: string, f: WorkItemFilters = {}) =>
    ['srv', s, 'repo', repo, 'items', { status: f.status ?? null, type: f.type ?? null, q: f.q ?? null }] as const,
  item: (s: string, repo: string, key: string) => ['srv', s, 'repo', repo, 'item', key] as const,
  itemFiles: (s: string, repo: string, key: string) => ['srv', s, 'repo', repo, 'item', key, 'files'] as const,
  itemFile: (s: string, repo: string, key: string, path: string) =>
    ['srv', s, 'repo', repo, 'item', key, 'files', path] as const,
  documents: (s: string, repo: string) => ['srv', s, 'repo', repo, 'documents'] as const,
  foundationRuns: (s: string, repo: string) => [s, 'foundation', repo, 'runs'] as const,
  document: (s: string, repo: string, path: string) => ['srv', s, 'repo', repo, 'documents', path] as const,
  foundationDocuments: (s: string, repo: string) => ['srv', s, 'foundation', repo, 'documents'] as const,
  foundationDocument: (s: string, repo: string, state: string | null, path: string | null) =>
    ['srv', s, 'foundation', repo, 'documents', 'content', state, path] as const,
  backlog: (s: string, repo: string, provider: BacklogProvider) => ['srv', s, 'repo', repo, 'backlog', provider] as const,
  backlogProviders: (s: string, repo: string) => ['srv', s, 'repo', repo, 'backlog', 'providers'] as const,
  workflows: (s: string, repo: string) => ['srv', s, 'repo', repo, 'workflows'] as const,
  workflow: (s: string, repo: string, id: string) => ['srv', s, 'repo', repo, 'workflows', id] as const,
  serverWorkflows: (s: string) => ['srv', s, 'workflows'] as const,
  serverWorkflow: (s: string, id: string) => ['srv', s, 'workflows', id] as const,
  repoSettings: (s: string, repo: string) => ['srv', s, 'repo', repo, 'settings'] as const,
  members: (s: string, repo: string) => ['srv', s, 'repo', repo, 'members'] as const,
  brainstorm: (s: string, repo: string) => ['srv', s, 'repo', repo, 'brainstorm'] as const,
  brainstormMessages: (s: string, repo: string) => ['srv', s, 'repo', repo, 'brainstorm', 'messages'] as const,
  /** The repo's active foundation session (items, header state). */
  session: (s: string, repo: string) => ['srv', s, 'repo', repo, 'session'] as const,
  /** Past sessions: the list, and (with an id) one archived session. */
  sessions: (s: string, repo: string, id?: string) =>
    (id ? ['srv', s, 'repo', repo, 'sessions', id] : ['srv', s, 'repo', repo, 'sessions']) as QueryKey,
  clarity: (s: string, repo: string) => ['srv', s, 'repo', repo, 'clarity'] as const,
  clarityQuestions: (s: string, repo: string, includeAnswered = false) =>
    [...qk.clarity(s, repo), 'questions', ...(includeAnswered ? ['history'] : [])] as const,
  runs: (s: string) => ['srv', s, 'runs'] as const,
  runList: (s: string, f: RunFilters = {}) => ['srv', s, 'runs', f] as const,
  run: (s: string, id: string) => ['srv', s, 'run', id] as const,
  runEvents: (s: string, id: string, after: number | null, limit: number) =>
    ['srv', s, 'run', id, 'events', after, limit] as const,
  runEventLog: (s: string, id: string) => ['srv', s, 'run', id, 'events', 'all'] as const,
  trace: (s: string, id: string, step?: string) => ['srv', s, 'run', id, 'trace', step ?? null] as const,
  changes: (s: string, id: string, step?: string) => ['srv', s, 'run', id, 'changes', step ?? null] as const,
  step: (s: string, id: string, execId: string) => ['srv', s, 'run', id, 'step', execId] as const,
  serverSettings: (s: string) => ['srv', s, 'settings'] as const,
  users: (s: string) => ['srv', s, 'users'] as const,
  audit: (s: string, f: AuditFilters = {}) => ['srv', s, 'audit', f] as const,
  auditAll: (s: string) => ['srv', s, 'audit'] as const,
  costs: (s: string, f: CostFilters = {}) => ['srv', s, 'costs', f] as const,
}

export interface RunFilters {
  repo?: string
  feature?: string
  status?: RunStatus
  since?: string
  limit?: number
}

// ------------------------------------------------------------------ plumbing

export interface Conn {
  serverId: string
  api: ApiClient
}

/** The active server's id and client, and whether queries may run (not signed out). */
export function useConn(): { conn: Conn | null; enabled: boolean } {
  const active = useActiveServer()
  if (!active) return { conn: null, enabled: false }
  return { conn: { serverId: active.serverId, api: active.api }, enabled: active.session !== 'signed_out' }
}

const live = { refetchInterval: LIVE_INTERVAL, refetchIntervalInBackground: false } as const
const NO_SERVER = ['srv', null] as const

export function noConn(): never {
  throw new Error('No server connection')
}

export function useApiQuery<T>(
  key: (s: string) => QueryKey,
  path: string,
  opts: { query?: Record<string, string | number | boolean | null | undefined>; enabled?: boolean; live?: boolean } = {},
) {
  const { conn, enabled } = useConn()
  return useQuery<T>({
    queryKey: conn ? key(conn.serverId) : [...NO_SERVER, path],
    queryFn: ({ signal }) => (conn ? conn.api.get<T>(path, opts.query, signal) : noConn()),
    enabled: enabled && (opts.enabled ?? true),
    ...(opts.live ? live : {}),
  })
}

interface MutationOptions<TVars, TData> {
  /** Keys to invalidate once it succeeded. */
  invalidate?: (s: string, vars: TVars, data: TData) => QueryKey[]
  errorTitle?: string
  silent?: boolean
}

export function useApiMutation<TVars, TData>(
  fn: (api: ApiClient, vars: TVars) => Promise<TData>,
  opts: MutationOptions<TVars, TData> = {},
) {
  const { conn } = useConn()
  const qc = useQueryClient()
  return useMutation<TData, Error, TVars>({
    mutationFn: (vars) => (conn ? fn(conn.api, vars) : noConn()),
    meta: { errorTitle: opts.errorTitle, silent: opts.silent },
    onSuccess: async (data, vars) => {
      if (!conn || !opts.invalidate) return
      await Promise.all(opts.invalidate(conn.serverId, vars, data).map((queryKey) => qc.invalidateQueries({ queryKey })))
    },
  })
}

const repoPath = (repo: string) => `/repos/${enc(repo)}`

export function useFoundationDocuments(repo: string) {
  return useApiQuery<FoundationDocumentIndex>(
    (s) => qk.foundationDocuments(s, repo),
    `${repoPath(repo)}/foundation/documents`,
    { enabled: !!repo, live: true },
  )
}

export function useFoundationDocumentContent(
  repo: string,
  state: 'working' | 'published' | null,
  path: string | null,
) {
  return useApiQuery<FoundationDocumentContent>(
    (s) => qk.foundationDocument(s, repo, state, path),
    `${repoPath(repo)}/foundation/documents/content`,
    { enabled: !!repo && !!state && !!path, query: { state, path } },
  )
}

export const FOUNDATION_PAGE_SIZE = 25

export function useFoundationHistory(repo: string, offset: number) {
  return useApiQuery<FoundationHistory>(
    (s) => [...qk.foundationRuns(s, repo), offset],
    `${repoPath(repo)}/foundation/runs`,
    { enabled: !!repo, query: { offset, limit: FOUNDATION_PAGE_SIZE } },
  )
}

export function useFoundationRun(repo: string, runId: string | null) {
  return useApiQuery<FoundationRun>(
    (s) => [s, 'foundation', repo, 'run', runId],
    `${repoPath(repo)}/foundation/runs/${enc(runId ?? '')}`,
    { enabled: !!repo && !!runId },
  )
}
const itemPath = (repo: string, key: string) => `${repoPath(repo)}/work-items/${enc(key)}`

// ------------------------------------------------------------------ server, me, repos

export const useServerInfo = () => useApiQuery<ServerInfo>(qk.info, '/server')
export const useMe = () => useApiQuery<Me>(qk.me, '/me')
export const useHealth = () => useApiQuery<Health>(qk.health, '/health')
export const useRepos = () => useApiQuery<Repo[]>(qk.repos, '/repos')
export const useRepo = (repo: string | undefined) =>
  useApiQuery<Repo>((s) => qk.repo(s, repo ?? ''), repoPath(repo ?? ''), { enabled: !!repo })

export function useAddRepo() {
  return useApiMutation((api, body: AddRepoBody) => api.post<Repo>('/repos', body), {
    errorTitle: "Couldn't add the project",
    invalidate: (s) => [qk.repos(s), qk.dashboards(s), qk.me(s)],
  })
}

export function useRemoveRepo() {
  return useApiMutation(
    (api, v: { repo: string; force?: boolean; deleteClone?: boolean }) =>
      api.delete<RemoveRepoResult>(repoPath(v.repo), { force: v.force, delete_clone: v.deleteClone }),
    { errorTitle: "Couldn't remove the project", invalidate: (s) => [qk.repos(s), qk.dashboards(s)] },
  )
}

// ------------------------------------------------------------------ dashboard

export const useDashboard = (w: DateWindow = {}) =>
  useApiQuery<Dashboard>((s) => qk.dashboard(s, null, w), '/dashboard', { query: { ...w }, live: true })

export const useRepoDashboard = (repo: string | undefined, w: DateWindow = {}) =>
  useApiQuery<Dashboard>((s) => qk.dashboard(s, repo ?? '', w), `${repoPath(repo ?? '')}/dashboard`, {
    query: { ...w },
    enabled: !!repo,
    live: true,
  })

/** One dashboard per repo (the project switcher's attention counts). */
export function useRepoDashboards(repos: string[], w: DateWindow = {}) {
  const { conn, enabled } = useConn()
  return useQueries({
    queries: repos.map((repo) => ({
      queryKey: conn ? qk.dashboard(conn.serverId, repo, w) : [...NO_SERVER, 'dashboard', repo],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        conn ? conn.api.get<Dashboard>(`${repoPath(repo)}/dashboard`, { ...w }, signal) : noConn(),
      enabled,
      ...live,
    })),
  })
}

// ------------------------------------------------------------------ work items

/** Every project's full work item list (what Advisory reads), one query per repo. */
export function useRepoWorkItems(repos: string[]) {
  const { conn, enabled } = useConn()
  return useQueries({
    queries: repos.map((repo) => ({
      queryKey: conn ? qk.itemList(conn.serverId, repo, {}) : [...NO_SERVER, 'items', repo],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        conn ? conn.api.get<WorkItem[]>(`${repoPath(repo)}/work-items`, {}, signal) : noConn(),
      enabled,
      ...live,
      refetchIntervalInBackground: platform.kind === 'desktop',
    })),
  })
}

export const useWorkItems = (repo: string | undefined, f: WorkItemFilters = {}) =>
  useApiQuery<WorkItem[]>((s) => qk.itemList(s, repo ?? '', f), `${repoPath(repo ?? '')}/work-items`, {
    query: { status: f.status, type: f.type, q: f.q },
    enabled: !!repo,
    live: true,
  })

export const useWorkItem = (repo: string | undefined, key: string | undefined) =>
  useApiQuery<WorkItemDetail>((s) => qk.item(s, repo ?? '', key ?? ''), itemPath(repo ?? '', key ?? ''), {
    enabled: !!repo && !!key,
    live: true,
  })

/** What a work item change makes stale: the item, the lists, dashboards and runs. */
function itemKeys(s: string, repo: string, key?: string): QueryKey[] {
  return [
    ...(key ? [qk.item(s, repo, key)] : []),
    qk.items(s, repo),
    qk.dashboards(s),
    ['srv', s, 'run'],
    qk.runs(s),
  ]
}

export function useCreateWorkItem(repo: string) {
  return useApiMutation((api, body: NewWorkItemBody) => api.post<CreatedWorkItem>(`${repoPath(repo)}/work-items`, body), {
    errorTitle: "Couldn't create the work item",
    invalidate: (s) => itemKeys(s, repo),
  })
}

export function useEditWorkItem(repo: string) {
  return useApiMutation(
    (api, v: { key: string; body: EditWorkItemBody }) => api.patch<WorkItem>(itemPath(repo, v.key), v.body),
    { errorTitle: "Couldn't save the work item", invalidate: (s, v) => itemKeys(s, repo, v.key) },
  )
}

export function useDeleteWorkItem(repo: string) {
  return useApiMutation((api, key: string) => api.delete<unknown>(itemPath(repo, key)), {
    errorTitle: "Couldn't delete the work item",
    invalidate: (s, key) => itemKeys(s, repo, key),
  })
}

export type WorkItemVerb = 'start' | 'pause' | 'resume' | 'retry'

const verbTitle: Record<WorkItemVerb, string> = {
  start: "Couldn't start it",
  pause: "Couldn't pause it",
  resume: "Couldn't resume it",
  retry: "Couldn't retry it",
}

/** POST /work-items/{key}/{start|pause|resume|retry}. */
export function useWorkItemAction(repo: string, verb: WorkItemVerb) {
  return useApiMutation((api, key: string) => api.post<WorkItem>(`${itemPath(repo, key)}/${verb}`), {
    errorTitle: verbTitle[verb],
    invalidate: (s, key) => itemKeys(s, repo, key),
  })
}

export const useStartWorkItem = (repo: string) => useWorkItemAction(repo, 'start')
export const usePauseWorkItem = (repo: string) => useWorkItemAction(repo, 'pause')
export const useResumeWorkItem = (repo: string) => useWorkItemAction(repo, 'resume')
export const useRetryWorkItem = (repo: string) => useWorkItemAction(repo, 'retry')

export function useSetWorkItemArchived(repo: string) {
  return useApiMutation(
    (api, v: { key: string; archived: boolean }) =>
      api.post<WorkItem>(`${itemPath(repo, v.key)}/${v.archived ? 'archive' : 'unarchive'}`),
    {
      errorTitle: "Couldn't change the archive state",
      invalidate: (s, v) => itemKeys(s, repo, v.key),
    },
  )
}

export function useRemoveWorkItemFromQueue(repo: string) {
  return useApiMutation((api, key: string) => api.post<WorkItem>(`${itemPath(repo, key)}/remove-from-queue`), {
    errorTitle: "Couldn't remove it from the queue",
    invalidate: (s, key) => itemKeys(s, repo, key),
  })
}

export function useAbortWorkItem(repo: string) {
  return useApiMutation(
    (api, v: { key: string } & AbortBody) => api.post<WorkItem>(`${itemPath(repo, v.key)}/abort`, { reason: v.reason }),
    { errorTitle: "Couldn't abort it", invalidate: (s, v) => itemKeys(s, repo, v.key) },
  )
}

export function useGateWorkItem(repo: string) {
  return useApiMutation(
    (api, v: { key: string } & GateBody) =>
      api.post<WorkItem>(`${itemPath(repo, v.key)}/gate`, { choice: v.choice, note: v.note || undefined }),
    { errorTitle: "Couldn't record the decision", invalidate: (s, v) => itemKeys(s, repo, v.key) },
  )
}

export function useImportWorkItems(repo: string) {
  return useApiMutation((api, body: ImportBody) => api.post<WorkItem[]>(`${repoPath(repo)}/work-items/import`, body), {
    errorTitle: "Couldn't import",
    invalidate: (s) => itemKeys(s, repo),
  })
}

export const useBacklog = (repo: string | undefined, provider: BacklogProvider) =>
  useApiQuery<Backlog>((s) => qk.backlog(s, repo ?? '', provider), `${repoPath(repo ?? '')}/backlog`, {
    query: { provider },
    enabled: !!repo && !!provider,
  })

export const useBacklogProviders = (repo: string | undefined) =>
  useApiQuery<BacklogProviderInfo[]>(
    (s) => qk.backlogProviders(s, repo ?? ''),
    `${repoPath(repo ?? '')}/backlog/providers`,
    { enabled: !!repo },
  )

// ------------------------------------------------------------------ runs

const TERMINAL: RunStatus[] = ['completed', 'failed', 'aborted']

export const useRuns = (f: RunFilters = {}) =>
  useApiQuery<RunListItem[]>((s) => qk.runList(s, f), '/runs', { query: { ...f } })

/** A run, refetched every 5 s until it completes, fails or is aborted. */
export function useRun(runId: string | null | undefined) {
  const { conn, enabled } = useConn()
  return useQuery<RunDetail>({
    queryKey: conn && runId ? qk.run(conn.serverId, runId) : [...NO_SERVER, 'run', runId],
    queryFn: ({ signal }) => (conn && runId ? conn.api.get<RunDetail>(`/runs/${enc(runId)}`, undefined, signal) : noConn()),
    enabled: enabled && !!runId,
    refetchInterval: (q) => (q.state.data && TERMINAL.includes(q.state.data.status) ? false : LIVE_INTERVAL),
    refetchIntervalInBackground: false,
  })
}

export const useRunEventsPage = (runId: string | undefined, after: number | null = null, limit = 500) =>
  useApiQuery<EventsPage>((s) => qk.runEvents(s, runId ?? '', after, limit), `/runs/${enc(runId ?? '')}/events`, {
    query: { after: after ?? undefined, limit },
    enabled: !!runId,
  })

/** Every event of a run, page by page (`next` is the last seq; an empty page ends it). */
export async function fetchAllEvents(api: ApiClient, runId: string, signal?: AbortSignal): Promise<RunEvent[]> {
  const all: RunEvent[] = []
  let after: number | null = null
  for (let guard = 0; guard < 1000; guard++) {
    const page: EventsPage = await api.get<EventsPage>(`/runs/${enc(runId)}/events`, { after: after ?? undefined, limit: 500 }, signal)
    if (!page.events.length) break
    all.push(...page.events)
    const next: number = page.next ?? page.events[page.events.length - 1].seq
    if (after !== null && next <= after) break
    after = next
  }
  return all
}

/** The whole event log of a run (history for finished steps, the traceability drawer). */
export function useRunEventLog(runId: string | undefined, opts: { enabled?: boolean } = {}) {
  const { conn, enabled } = useConn()
  return useQuery<RunEvent[]>({
    queryKey: conn && runId ? qk.runEventLog(conn.serverId, runId) : [...NO_SERVER, 'events', runId],
    queryFn: ({ signal }) => (conn && runId ? fetchAllEvents(conn.api, runId, signal) : noConn()),
    enabled: enabled && !!runId && (opts.enabled ?? true),
  })
}

export const useTrace = (runId: string | undefined, step?: string) =>
  useApiQuery<Trace>((s) => qk.trace(s, runId ?? '', step), `/runs/${enc(runId ?? '')}/trace`, {
    query: { step },
    enabled: !!runId,
  })

export const useChanges = (runId: string | undefined, step?: string) =>
  useApiQuery<Changes>((s) => qk.changes(s, runId ?? '', step), `/runs/${enc(runId ?? '')}/changes`, {
    query: { step },
    enabled: !!runId,
  })

export const useStep = (runId: string | undefined, execId: string | undefined) =>
  useApiQuery<StepRecord>((s) => qk.step(s, runId ?? '', execId ?? ''), `/runs/${enc(runId ?? '')}/steps/${enc(execId ?? '')}`, {
    enabled: !!runId && !!execId,
  })

function runKeys(s: string, runId: string): QueryKey[] {
  return [qk.run(s, runId), qk.runs(s), ['srv', s, 'repo'], qk.dashboards(s)]
}

export function useResumeRun() {
  return useApiMutation(
    (api, v: { runId: string } & ResumeBody) =>
      api.post<StartedRun>(`/runs/${enc(v.runId)}/resume`, { inputs: v.inputs, choice: v.choice }),
    { errorTitle: "Couldn't resume the run", invalidate: (s, v) => runKeys(s, v.runId) },
  )
}

export function useDecideGate() {
  return useApiMutation(
    (api, v: { runId: string; stepId: string; choice: string }) =>
      api.post<RunBrief>(`/runs/${enc(v.runId)}/gates/${enc(v.stepId)}`, { choice: v.choice }),
    { errorTitle: "Couldn't record the decision", invalidate: (s, v) => runKeys(s, v.runId) },
  )
}

export function useAbortRun() {
  return useApiMutation(
    (api, v: { runId: string; reason?: string }) => api.post<RunBrief>(`/runs/${enc(v.runId)}/abort`, { reason: v.reason }),
    { errorTitle: "Couldn't abort the run", invalidate: (s, v) => runKeys(s, v.runId) },
  )
}

// ------------------------------------------------------------------ workflows

export const useWorkflows = (repo: string | undefined) =>
  useApiQuery<WorkflowSummary[]>((s) => qk.workflows(s, repo ?? ''), `${repoPath(repo ?? '')}/workflows`, {
    enabled: !!repo,
  })

/** The server's workflows, shared by every project (built-in and installed on the server). */
export const useServerWorkflows = () => useApiQuery<WorkflowSummary[]>(qk.serverWorkflows, '/workflows')

export const useServerWorkflow = (id: string | undefined) =>
  useApiQuery<Workflow>((s) => qk.serverWorkflow(s, id ?? ''), `/workflows/${enc(id ?? '')}`, { enabled: !!id })

export const useWorkflow = (repo: string | undefined, id: string | undefined) =>
  useApiQuery<Workflow>((s) => qk.workflow(s, repo ?? '', id ?? ''), `${repoPath(repo ?? '')}/workflows/${enc(id ?? '')}`, {
    enabled: !!repo && !!id,
  })

// ------------------------------------------------------------------ settings, members, users

export const useServerSettings = () => useApiQuery<ServerSettings>(qk.serverSettings, '/server/settings')

export function usePutServerSettings() {
  return useApiMutation((api, body: ServerSettingsBody) => api.put<ServerSettings>('/server/settings', body), {
    errorTitle: "Couldn't save the server settings",
    invalidate: (s) => [qk.serverSettings(s)],
  })
}

export const useRepoSettings = (repo: string | undefined) =>
  useApiQuery<RepoSettings>((s) => qk.repoSettings(s, repo ?? ''), `${repoPath(repo ?? '')}/settings`, {
    enabled: !!repo,
  })

export function usePutRepoSettings(repo: string) {
  return useApiMutation((api, body: RepoSettingsBody) => api.put<RepoSettings>(`${repoPath(repo)}/settings`, body), {
    errorTitle: "Couldn't save the project settings",
    invalidate: (s) => [qk.repoSettings(s, repo)],
  })
}

export const useMembers = (repo: string | undefined) =>
  useApiQuery<Member[]>((s) => qk.members(s, repo ?? ''), `${repoPath(repo ?? '')}/members`, { enabled: !!repo })

export function useSetMember(repo: string) {
  return useApiMutation(
    (api, { who, role }: SetMemberArgs) => api.put<Member>(`${repoPath(repo)}/members/${enc(who)}`, { role }),
    {
      errorTitle: "Couldn't change the role",
      invalidate: (s) => [qk.members(s, repo), qk.me(s)],
    },
  )
}

/** `who` is a user id or an email. */
export function useRemoveMember(repo: string) {
  return useApiMutation((api, who: string) => api.delete<unknown>(`${repoPath(repo)}/members/${enc(who)}`), {
    errorTitle: "Couldn't remove the member",
    invalidate: (s) => [qk.members(s, repo), qk.me(s)],
  })
}

export const useUsers = (opts: { enabled?: boolean } = {}) => useApiQuery<User[]>(qk.users, '/users', opts)

// ------------------------------------------------------------------ audit

/** The audit trail, newest first; `fetchNextPage` loads older entries (cursor `before`). */
export function useAudit(f: AuditFilters = {}) {
  const { conn, enabled } = useConn()
  return useInfiniteQuery({
    queryKey: conn ? qk.audit(conn.serverId, f) : [...NO_SERVER, 'audit', f],
    queryFn: ({ pageParam, signal }) =>
      conn ? conn.api.get<AuditPage>('/audit', { ...f, before: pageParam }, signal) : noConn(),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.next ?? undefined,
    enabled,
  })
}

/** The whole (filtered) audit trail as one CSV, read page by page with X-Next-Before. */
export async function exportAuditCsv(api: ApiClient, f: AuditFilters = {}): Promise<string> {
  let before: string | undefined
  const parts: string[] = []
  for (let guard = 0; guard < 10_000; guard++) {
    const { text, headers } = await api.download('/audit', { ...f, limit: 500, before, format: 'csv' })
    const body = parts.length ? text.replace(/^[^\n]*\n?/, '') : text // keep one header row
    if (body) parts.push(body.endsWith('\n') ? body : `${body}\n`)
    const next = headers.get('X-Next-Before')
    if (!next || next === before) break
    before = next
  }
  return parts.join('')
}

export function useExportAuditCsv() {
  return useApiMutation((api, f: AuditFilters) => exportAuditCsv(api, f), { errorTitle: "Couldn't export the audit" })
}

// ------------------------------------------------------------------ brainstorm, clarity, builds

export const useBrainstorm = (repo: string | undefined) =>
  useApiQuery<BrainstormStatus>((s) => qk.brainstorm(s, repo ?? ''), `${repoPath(repo ?? '')}/brainstorm`, {
    enabled: !!repo,
  })

export const useBrainstormMessages = (repo: string | undefined) =>
  useApiQuery<BrainstormMessage[]>((s) => qk.brainstormMessages(s, repo ?? ''), `${repoPath(repo ?? '')}/brainstorm/messages`, {
    enabled: !!repo,
  })

export function useStartBrainstorm(repo: string) {
  return useApiMutation((api, body: StartBrainstormBody) => api.post<StartedRun>(`${repoPath(repo)}/brainstorm`, body), {
    errorTitle: "Couldn't start the brainstorm",
    invalidate: (s) => [qk.brainstorm(s, repo), qk.clarity(s, repo)],
  })
}

export function useResetBrainstorm(repo: string) {
  return useApiMutation(
    (api, body: ResetBrainstormBody) => api.post<StartedRun>(`${repoPath(repo)}/brainstorm/reset`, body),
    {
      errorTitle: "Couldn't reset the brainstorm",
      invalidate: (s) => [qk.brainstorm(s, repo), qk.clarity(s, repo), qk.documents(s, repo)],
    },
  )
}

export function useRestoreBrainstorm(repo: string) {
  return useApiMutation(
    (api, body: RestoreBrainstormBody) =>
      api.post<StartedRun>(`${repoPath(repo)}/brainstorm/restore`, body),
    {
      errorTitle: "Couldn't restore the brainstorm",
      silent: true,
      invalidate: (s) => [
        qk.brainstorm(s, repo),
        qk.clarity(s, repo),
        qk.documents(s, repo),
        qk.foundationRuns(s, repo),
      ],
    },
  )
}

export function useSendBrainstormMessage(repo: string) {
  return useApiMutation(
    (api, body: SendBrainstormBody) => api.post<SentBrainstormMessage>(`${repoPath(repo)}/brainstorm/messages`, body),
    { errorTitle: "Couldn't send the message", invalidate: (s) => [qk.brainstorm(s, repo)] },
  )
}

export const useClarity = (repo: string | undefined) =>
  useApiQuery<ClarityStatus>((s) => qk.clarity(s, repo ?? ''), `${repoPath(repo ?? '')}/clarity`, { enabled: !!repo })

export const useClarityQuestions = (
  repo: string | undefined,
  { includeAnswered = false }: { includeAnswered?: boolean } = {},
) =>
  useApiQuery<ClarityQuestion[]>(
    (s) => qk.clarityQuestions(s, repo ?? '', includeAnswered),
    `${repoPath(repo ?? '')}/clarity/questions${includeAnswered ? '?include_answered=true' : ''}`,
    { enabled: !!repo },
  )

const clarityKeys = (s: string, repo: string) => [
  qk.clarity(s, repo),
  qk.brainstorm(s, repo),
  qk.clarityQuestions(s, repo),
  qk.clarityQuestions(s, repo, true),
]

export function useStartClarity(repo: string) {
  return useApiMutation((api, body: StartClarityBody) => api.post<StartedRun>(`${repoPath(repo)}/clarity`, body), {
    errorTitle: "Couldn't start clarity",
    invalidate: (s) => clarityKeys(s, repo),
  })
}

export function useAnswerClarity(repo: string) {
  return useApiMutation(
    (api, body: ClarityAnswersBody) => api.post<ClarityAnswersResult>(`${repoPath(repo)}/clarity/answers`, body),
    { errorTitle: "Couldn't record the answers", invalidate: (s) => clarityKeys(s, repo) },
  )
}

export function useValidateClarity(repo: string) {
  return useApiMutation((api, _: void) => api.post<StartedRun>(`${repoPath(repo)}/clarity/validate`), {
    errorTitle: "Couldn't validate",
    invalidate: (s) => clarityKeys(s, repo),
  })
}

export function useMergeClarity(repo: string) {
  return useApiMutation((api, _: void) => api.post<ClarityMergeResult>(`${repoPath(repo)}/clarity/merge`), {
    errorTitle: "Couldn't merge clarity",
    invalidate: (s) => clarityKeys(s, repo),
  })
}

export function useStartBuild(repo: string) {
  return useApiMutation((api, body: StartBuildBody) => api.post<StartedRun>(`${repoPath(repo)}/builds`, body), {
    errorTitle: "Couldn't start the build",
    invalidate: (s) => [qk.runs(s), qk.dashboards(s)],
  })
}

// ------------------------------------------------------------------ costs

export const useCosts = (f: CostFilters = {}) => useApiQuery<Costs>((s) => qk.costs(s, f), '/costs', { query: { ...f } })

// ------------------------------------------------------------------ files and documents

/** The files a work item changed; `live` polls while its run is going. */
export const useItemFiles = (repo: string, key: string, opts: { live?: boolean } = {}) =>
  useApiQuery<ItemFiles>((s) => qk.itemFiles(s, repo, key), `${itemPath(repo, key)}/files`, { live: opts.live })

export const useItemFileContent = (repo: string, key: string, path: string | null) =>
  useApiQuery<FileContent>((s) => qk.itemFile(s, repo, key, path ?? ''), `${itemPath(repo, key)}/files/content`, {
    query: { path },
    enabled: !!path,
  })

/** The project's documents, polled so the list follows files the agent (or anyone) changes. */
export const useDocuments = (repo: string) =>
  useApiQuery<ProjectDocuments>((s) => qk.documents(s, repo), `${repoPath(repo)}/documents`, { live: true })

export const useDocumentContent = (repo: string, path: string | null, version?: string) =>
  useApiQuery<FileContent>((s) => [...qk.document(s, repo, path ?? ''), version ?? ''], `${repoPath(repo)}/documents/content`, {
    query: { path },
    enabled: !!path,
  })

export function useUploadDocuments(repo: string) {
  return useApiMutation(
    (api, files: File[]) => {
      const form = new FormData()
      for (const f of files) form.append('files', f, f.name)
      return api.postForm<UploadedDocuments>(`${repoPath(repo)}/documents`, form)
    },
    { errorTitle: "Couldn't attach the files", invalidate: (s) => [qk.documents(s, repo)] },
  )
}
