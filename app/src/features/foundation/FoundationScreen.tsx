import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import { FOUNDATION_PAGE_SIZE, useFoundationHistory, useFoundationRun } from '@/api/queries'
import { SessionWorkspace } from '@/features/session/SessionWorkspace'
import { cn } from '@/lib/cn'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import { Button, Eyebrow, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'

const workflowLabel = (workflow: string) =>
  workflow === 'brainstorming'
    ? 'Brainstorming'
    : workflow === 'consolidation-validate'
      ? 'Fidelity Foundation validation'
      : 'Fidelity Foundation'

function ReadError({ error }: { error: unknown }) {
  return <p role="alert" className="text-sm text-critical-ink">{errorMessage(error)}</p>
}

/** The repo's foundation runs, read-only (a past session is restored from the session's History). */
function RunHistory({ repo }: { repo: string }) {
  const [offset, setOffset] = useState(0)
  const [runId, setRunId] = useState<string | null>(null)
  const history = useFoundationHistory(repo, offset)
  const run = useFoundationRun(repo, runId)
  const move = (next: number) => {
    setRunId(null)
    setOffset(next)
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
                onClick={() => setRunId(item.id)}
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
      {run.data && (
        <section className="flex min-w-0 flex-col gap-3 rounded-sm border border-line bg-card p-4">
          <h2 className="text-heading font-semibold">{workflowLabel(run.data.workflow_id)} details</h2>
          <p className="break-all font-mono text-xs text-muted">{run.data.id}</p>
          {run.data.restored_from_run_id && (
            <p className="break-all text-sm text-muted">Restored from {run.data.restored_from_run_id}</p>
          )}
          {run.data.verdict && <p className="text-sm font-semibold">Verdict: {run.data.verdict}</p>}
          {run.data.workflow_id === 'brainstorming' ? (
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
        </section>
      )}
    </div>
  )
}

function FoundationPage({ repo }: { repo: string }) {
  const fillTab = 'desk:min-h-0 desk:flex-1 desk:max-xl:flex-none data-[state=inactive]:hidden'
  return (
    <Page fill className="flex min-w-0 flex-col gap-5 desk:overflow-y-auto">
      <Breadcrumb repo={repo} trail={[{ label: 'Brainstorming' }]} />
      <header className="flex min-w-0 flex-col gap-1">
        <Eyebrow>Fidelity Foundation</Eyebrow>
        <h1 className="text-display font-semibold">Brainstorming</h1>
        <p className="max-w-3xl text-sm text-muted">
          Talk the project through with Compose. When you agree on the design, start Fidelity Consolidation: it writes the
          project documents and says what comes next.
        </p>
      </header>
      <Tabs defaultValue="workspace" className="flex min-w-0 flex-col desk:min-h-0 desk:flex-1 desk:max-xl:flex-none">
        <TabsList aria-label="Project foundation" className="mb-4">
          <TabsTrigger value="workspace">Session</TabsTrigger>
          <TabsTrigger value="history">Run history</TabsTrigger>
        </TabsList>
        <TabsContent
          value="workspace"
          className={cn('pt-0 desk:flex desk:flex-col', fillTab)}
        >
          <SessionWorkspace repo={repo} />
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
