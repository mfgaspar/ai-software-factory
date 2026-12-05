import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import {
  FOUNDATION_PAGE_SIZE,
  LIVE_INTERVAL,
  useAbortRun,
  useBrainstorm,
  useFoundationDocuments,
  useFoundationHistory,
  useFoundationRun,
  useRestoreBrainstorm,
  useRun,
} from '@/api/queries'
import type { FoundationTextDocument } from '@/api/types'
import { DocumentsPanel } from '@/features/files/DocumentsPanel'
import { BrainstormPanel } from '@/features/project-new/BrainstormPanel'
import { ClarityPanel } from '@/features/project-new/ClarityPanel'
import { cn } from '@/lib/cn'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Eyebrow,
  Field,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/ui'

const workflowLabel = (workflow: string) =>
  workflow === 'brainstorm' ? 'Brainstorm' : workflow === 'clarity-validate' ? 'Clarity validation' : 'Clarity'

function isTerminalRunStatus(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'aborted'
}

function ReadError({ error }: { error: unknown }) {
  return <p role="alert" className="text-sm text-critical-ink">{errorMessage(error)}</p>
}

function Documents({ documents, empty }: { documents: FoundationTextDocument[]; empty: string }) {
  const [path, setPath] = useState('')
  const document = documents.find((item) => item.path === path) ?? documents[0]
  if (!document) return <p className="text-sm text-muted">{empty}</p>
  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        Document
        <select
          value={document.path}
          onChange={(event) => setPath(event.currentTarget.value)}
          className="max-w-full rounded-sm border border-line bg-paper p-2 font-mono"
        >
          {documents.map((item) => <option key={item.path}>{item.path}</option>)}
        </select>
      </label>
      <pre className="min-w-0 whitespace-pre-wrap break-words rounded-sm border border-line bg-card p-4 text-sm">
        {document.text}
      </pre>
    </div>
  )
}

function RunHistory({ repo }: { repo: string }) {
  const [offset, setOffset] = useState(0)
  const [runId, setRunId] = useState<string | null>(null)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [restoreError, setRestoreError] = useState<string | null>(null)
  const [restoreWarnings, setRestoreWarnings] = useState<string[]>([])
  const history = useFoundationHistory(repo, offset)
  const run = useFoundationRun(repo, runId)
  const brainstorm = useBrainstorm(repo)
  const activeRun = brainstorm.data?.active_run
  const activeRunDetail = useRun(activeRun?.id)
  const abort = useAbortRun()
  const restore = useRestoreBrainstorm(repo)
  const canRestore = run.data?.workflow_id === 'brainstorm'
    && (run.data.status === 'completed' || run.data.status === 'aborted')
    && run.data.id !== activeRun?.id
  const move = (next: number) => {
    setRunId(null)
    setOffset(next)
    setRestoreError(null)
    setRestoreWarnings([])
  }
  const restoreSelected = async () => {
    const selected = run.data
    if (!selected || !canRestore || restoring) return
    setRestoring(true)
    setRestoreError(null)
    try {
      if (activeRun) {
        let current = await activeRunDetail.refetch()
        if (current.isError) throw current.error
        if (current.data?.status !== 'completed' && current.data?.status !== 'aborted') {
          await abort.mutateAsync({ runId: activeRun.id })
          current = await activeRunDetail.refetch()
        }
        while (!isTerminalRunStatus(current.data?.status)) {
          if (current.isError) throw current.error
          await new Promise((resolve) => window.setTimeout(resolve, LIVE_INTERVAL))
          current = await activeRunDetail.refetch()
        }
      }
      const result = await restore.mutateAsync({ run_id: selected.id })
      setRestoreWarnings(result.warnings ?? [])
      setRestoreOpen(false)
    } catch (error) {
      setRestoreError(errorMessage(error))
    } finally {
      setRestoring(false)
    }
  }
  if (history.isError) return <ReadError error={history.error} />
  if (!history.data) return <p role="status">Loading run history…</p>
  return (
    <div className="flex flex-col gap-4">
      {history.data.runs.length === 0 && <p className="text-sm text-muted">No foundation runs on this page.</p>}
      <ul className="flex flex-wrap gap-2" aria-label="Foundation runs">
        {history.data.runs.map((item) => {
          const date = item.started_at ?? item.created_at
          return (
            <li key={item.id}>
              <Button
                size="sm"
                variant="secondary"
                aria-pressed={runId === item.id}
                onClick={() => {
                  setRunId(item.id)
                  setRestoreError(null)
                  setRestoreWarnings([])
                }}
              >
                {workflowLabel(item.workflow_id)} · {item.status}{item.verdict && ` · ${item.verdict}`}
                {' · '}<time dateTime={date}>{new Date(date).toLocaleString()}</time>
              </Button>
            </li>
          )
        })}
      </ul>
      {(offset > 0 || history.data.has_more) && (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => move(offset - FOUNDATION_PAGE_SIZE)}>Newer</Button>
          <Button size="sm" variant="secondary" disabled={!history.data.has_more} onClick={() => move(offset + FOUNDATION_PAGE_SIZE)}>Older</Button>
        </div>
      )}
      {run.isError && <ReadError error={run.error} />}
      {runId && run.isPending && <p role="status">Loading run details…</p>}
      {restoreWarnings.length > 0 && (
        <ul role="status" aria-label="Restore warnings" className="flex flex-col gap-1 text-sm text-muted">
          {restoreWarnings.map((warning, index) => <li key={`${index}-${warning}`}>{warning}</li>)}
        </ul>
      )}
      {run.data && (
        <section className="flex min-w-0 flex-col gap-3 rounded-sm border border-line bg-card p-4">
          <h2 className="text-heading font-semibold">{workflowLabel(run.data.workflow_id)} details</h2>
          <p className="break-all font-mono text-xs text-muted">{run.data.id}</p>
          {run.data.restored_from_run_id && (
            <p className="break-all text-sm text-muted">Restored from {run.data.restored_from_run_id}</p>
          )}
          {run.data.verdict && <p className="text-sm font-semibold">Verdict: {run.data.verdict}</p>}
          {run.data.workflow_id === 'brainstorm' ? (
            run.data.messages.length === 0 ? <p>No saved conversation for this run.</p> : (
              <ol className="flex flex-col gap-3">
                {run.data.messages.map((message, index) => (
                  <li key={index}>
                    <span className="text-sm font-semibold">{message.by ?? message.from}</span>
                    <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
                  </li>
                ))}
              </ol>
            )
          ) : run.data.steps.length === 0 ? <p>No saved steps for this run.</p> : (
            <ol className="flex flex-col gap-2">
              {run.data.steps.map((step) => (
                <li key={step.exec_id} className="break-words text-sm">
                  <span className="font-mono">{step.step_id}</span> · {step.status}
                </li>
              ))}
            </ol>
          )}
          {canRestore && (
            <Button
              size="sm"
              variant="secondary"
              disabled={restoring}
              onClick={() => {
                setRestoreError(null)
                setRestoreWarnings([])
                setRestoreOpen(true)
              }}
            >
              Restore this brainstorm
            </Button>
          )}
        </section>
      )}
      <Dialog
        open={restoreOpen}
        onOpenChange={(open) => {
          if (!restoring) setRestoreOpen(open)
        }}
      >
        <DialogContent
          size="sm"
          title="Restore this brainstorm?"
          description="The current session will be saved to history, and the selected conversation will become active. The selected run and its history will remain available."
          showClose={!restoring}
        >
          {restoreError && <p role="alert" className="text-sm text-critical-ink">{restoreError}</p>}
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={restoring}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={restoring}
              loading={restoring}
              onClick={() => void restoreSelected()}
            >
              Restore selected run
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FoundationPage({ repo }: { repo: string }) {
  const documents = useFoundationDocuments(repo)
  const brainstorm = useBrainstorm(repo)
  const [thenClarity, setThenClarity] = useState(true)
  const pending = <p role="status">Loading foundation documents…</p>
  const running = brainstorm.data?.active_run
  const autoClarity = running ? brainstorm.data?.then_clarity : thenClarity
  const fillTab = 'desk:min-h-0 desk:flex-1 desk:max-xl:flex-none data-[state=inactive]:hidden'
  return (
    <Page fill className="flex min-w-0 flex-col gap-5 desk:overflow-y-auto">
      <Breadcrumb repo={repo} trail={[{ label: 'Brainstorm again' }]} />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Eyebrow>Foundation</Eyebrow>
          <h1 className="text-display font-semibold">Brainstorm again</h1>
          <p className="max-w-3xl text-sm text-muted">
            Talk the design through with the architect agent. Approve the design summary and Clarity refreshes the
            project’s foundation from it.
          </p>
        </div>
        {running ? (
          <Badge variant={autoClarity ? 'info' : 'neutral'} className="max-w-full whitespace-normal">
            {autoClarity ? 'Fidelity review starts when the summary is approved' : 'Clarity is started by hand'}
          </Badge>
        ) : (
          <Field label="Run Clarity when the summary is approved" inline>
            <Switch checked={thenClarity} onCheckedChange={setThenClarity} />
          </Field>
        )}
      </header>
      <Tabs defaultValue="workspace" className="flex min-w-0 flex-col desk:min-h-0 desk:flex-1 desk:max-xl:flex-none">
        <TabsList aria-label="Project foundation" className="mb-4">
          <TabsTrigger value="workspace">Brainstorm &amp; Fidelity review</TabsTrigger>
          <TabsTrigger value="published">Published</TabsTrigger>
          <TabsTrigger value="working">Working</TabsTrigger>
          <TabsTrigger value="history">Run history</TabsTrigger>
        </TabsList>
        <TabsContent
          value="workspace"
          className={cn(
            'grid grid-cols-[minmax(0,1fr)] gap-4 pt-0 xl:grid-cols-[260px_minmax(0,1fr)_minmax(0,1fr)] 2xl:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)] desk:xl:grid-rows-[minmax(0,1fr)]',
            fillTab,
          )}
        >
          <DocumentsPanel repo={repo} className="max-h-[360px] xl:max-h-none desk:min-h-0" />
          <BrainstormPanel repo={repo} thenClarity={autoClarity} fill />
          <ClarityPanel
            repo={repo}
            title="Fidelity review"
            className="desk:min-h-0"
            bodyClassName="desk:min-h-0 desk:flex-1 desk:overflow-y-auto"
          />
        </TabsContent>
        <TabsContent value="published" className={cn('flex flex-col gap-3 pt-0 desk:overflow-y-auto', fillTab)}>
          <p className="text-sm text-muted">The foundation on the default branch that features build on.</p>
          {documents.isError ? <ReadError error={documents.error} /> : documents.data ? (
            <>
              {documents.data.published_commit && (
                <p className="font-mono text-xs text-muted">Default branch commit: {documents.data.published_commit.slice(0, 12)}</p>
              )}
              <Documents documents={documents.data.published} empty="No foundation has been published yet." />
            </>
          ) : pending}
        </TabsContent>
        <TabsContent value="working" className={cn('flex flex-col gap-3 pt-0 desk:overflow-y-auto', fillTab)}>
          <p className="text-sm text-muted">Current Brainstorm and Clarity documents. These can include changes not yet published.</p>
          {documents.isError ? <ReadError error={documents.error} /> : documents.data ? (
            <Documents documents={documents.data.working} empty="No working documents yet." />
          ) : pending}
        </TabsContent>
        <TabsContent value="history" className={cn('pt-0 desk:overflow-y-auto', fillTab)}>
          <RunHistory repo={repo} />
        </TabsContent>
      </Tabs>
    </Page>
  )
}

export default function FoundationScreen() {
  const repo = useParams().repo ?? ''
  return <FoundationPage key={repo} repo={repo} />
}
