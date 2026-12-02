import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import {
  FOUNDATION_PAGE_SIZE,
  useFoundationDocuments,
  useFoundationHistory,
  useFoundationRun,
} from '@/api/queries'
import type { FoundationDocument } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { Page } from '@/shell/Page'
import { Button, Eyebrow, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'

const workflowLabel = (workflow: string) =>
  workflow === 'brainstorm' ? 'Brainstorm' : workflow === 'clarity-validate' ? 'Clarity validation' : 'Clarity'

function ReadError({ error }: { error: unknown }) {
  return <p role="alert" className="text-sm text-critical-ink">{errorMessage(error)}</p>
}

function Documents({ documents, empty }: { documents: FoundationDocument[]; empty: string }) {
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
              <Button size="sm" variant="secondary" aria-pressed={runId === item.id} onClick={() => setRunId(item.id)}>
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
        </section>
      )}
    </div>
  )
}

function FoundationPage({ repo }: { repo: string }) {
  const documents = useFoundationDocuments(repo)
  const range = useDateRange()
  const pending = <p role="status">Loading foundation documents…</p>
  return (
    <Page className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Eyebrow>{repo}</Eyebrow>
          <h1 className="text-display font-semibold">Foundation</h1>
        </div>
        <Button asChild variant="secondary" size="sm">
          <Link to={projectPath(repo) + range.search}>Project dashboard</Link>
        </Button>
      </header>
      <Tabs defaultValue="published">
        <TabsList aria-label="Project foundation" className="mb-4">
          <TabsTrigger value="published">Published</TabsTrigger>
          <TabsTrigger value="working">Working</TabsTrigger>
          <TabsTrigger value="history">Run history</TabsTrigger>
        </TabsList>
        <TabsContent value="published" className="flex flex-col gap-3">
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
        <TabsContent value="working" className="flex flex-col gap-3">
          <p className="text-sm text-muted">Current Brainstorm and Clarity documents. These can include changes not yet published.</p>
          {documents.isError ? <ReadError error={documents.error} /> : documents.data ? (
            <Documents documents={documents.data.working} empty="No working documents yet." />
          ) : pending}
        </TabsContent>
        <TabsContent value="history">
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
