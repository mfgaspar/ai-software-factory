import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import {
  FOUNDATION_PAGE_SIZE,
  LIVE_INTERVAL,
  useAbortRun,
  useBrainstorm,
  useFoundationHistory,
  useFoundationRun,
  useRestoreBrainstorm,
  useRun,
} from '@/api/queries'
import {
  FidelityFoundationActivity,
  FidelityFoundationWorkspace,
} from '@/features/foundation/FidelityFoundationWorkspace'
import { cn } from '@/lib/cn'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Eyebrow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/ui'

const workflowLabel = (workflow: string) =>
  workflow === 'brainstorm'
    ? 'Brainstorm'
    : workflow === 'clarity-validate'
      ? 'Fidelity Foundation validation'
      : 'Fidelity Foundation'

function isTerminalRunStatus(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'failed' || status === 'aborted'
}

function ReadError({ error }: { error: unknown }) {
  return <p role="alert" className="text-sm text-critical-ink">{errorMessage(error)}</p>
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
  const fillTab = 'desk:min-h-0 desk:flex-1 desk:max-xl:flex-none data-[state=inactive]:hidden'
  return (
    <Page fill className="flex min-w-0 flex-col gap-5 desk:overflow-y-auto">
      <Breadcrumb repo={repo} trail={[{ label: 'Brainstorm' }]} />
      <header className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <Eyebrow>Fidelity Foundation</Eyebrow>
          <h1 className="text-display font-semibold">Brainstorm</h1>
          <p className="max-w-3xl text-sm text-muted">
            Talk the design through with the architect agent. Approving the design summary automatically starts the
            Fidelity Foundation refresh.
          </p>
        </div>
        <FidelityFoundationActivity repo={repo} variant="header" />
      </header>
      <Tabs defaultValue="workspace" className="flex min-w-0 flex-col desk:min-h-0 desk:flex-1 desk:max-xl:flex-none">
        <TabsList aria-label="Project foundation" className="mb-4">
          <TabsTrigger value="workspace">Fidelity Foundation</TabsTrigger>
          <TabsTrigger value="history">Run history</TabsTrigger>
        </TabsList>
        <TabsContent
          value="workspace"
          className={cn('pt-0 desk:flex desk:flex-col', fillTab)}
        >
          <FidelityFoundationWorkspace repo={repo} showActivity={false} />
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
