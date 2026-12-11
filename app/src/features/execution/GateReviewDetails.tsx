import { useState } from 'react'
import { errorMessage } from '@/api/client'
import type { RunEvent, RunWaiting, StepChanges, WorkflowDefinition, WorkItem, WorkflowQuestion } from '@/api/types'
import { useItemFileContent } from '@/api/queries'
import { DEFAULT_GATE_OPTIONS } from '@/api/workItemActions'
import { FileViewer } from '@/features/files/FileViewer'
import { tourTarget } from '@/features/advisory/tour/target'
import { MarkdownContent } from '@/ui/MarkdownContent'
import { Button, ErrorNote } from '@/ui'
import { messagesFor } from './logLines'
import { directUnconditionalSuccessor, gateDocPath, gateKind, gateReviewEffects } from './gateKind'
import { allCards, previousCommand, type StepGroup } from './pipeline'

interface GateReviewState {
  eventsLoading?: boolean
  eventsError?: unknown
  changesLoading?: boolean
  changesError?: unknown
}

export function gateContext(
  item: WorkItem,
  waiting: RunWaiting | null | undefined,
  groups: StepGroup[],
  events: RunEvent[],
  changesByExec: Map<string, StepChanges>,
  definition?: WorkflowDefinition | null,
  state: GateReviewState = {},
) {
  const stepId = item.waiting_for?.step_id ?? waiting?.step_id ?? null
  const card = stepId ? (allCards(groups).find((c) => c.id === stepId) ?? null) : null
  const subject = stepId ? previousCommand(groups, stepId) : null
  const execIds = subject?.execs.map((e) => e.exec_id) ?? []
  const lastGateEvent = [...events].reverse().find((e) => e.type === 'gate_waiting' && e.step_id === stepId)
  const message =
    waiting?.message ??
    (lastGateEvent?.type === 'gate_waiting' ? lastGateEvent.message : null) ??
    card?.gate?.message ??
    item.reason
  const known =
    waiting?.options ?? (lastGateEvent?.type === 'gate_waiting' ? lastGateEvent.options : null) ?? card?.gate?.options
  const options = known?.length ? known : DEFAULT_GATE_OPTIONS
  const kind = gateKind(stepId)
  const changes = execIds.map((id) => changesByExec.get(id)).filter((c): c is StepChanges => !!c)
  const handoffs = (waiting?.questions ?? [])
    .filter((question) => question.kind === 'handoff' && !question.answer && !question.obsolete && question.question.trim())
    .map((question) => ({
      id: question.id,
      question: question.question.trim(),
      approver: question.approver?.trim() || null,
    }))
  const nextStep = directUnconditionalSuccessor(definition, stepId)
  return {
    stepId,
    kind,
    docPath: gateDocPath(kind, changes.flatMap((c) => c.files), message),
    message,
    options,
    skills: waiting?.skills,
    skillsLoading: waiting === undefined,
    /** From the workflow definition; null (no badge) until it is known. */
    onReject: card?.gate?.onReject ?? null,
    nextStep,
    subject,
    messages: messagesFor(events, execIds),
    changes,
    handoffs,
    eventsLoading: state.eventsLoading ?? false,
    eventsError: state.eventsError ?? null,
    changesLoading: state.changesLoading ?? false,
    changesError: state.changesError ?? null,
  }
}

export type GateContext = ReturnType<typeof gateContext>

export function QaDiff({
  ctx,
  repo,
  itemKey,
}: {
  ctx: GateContext
  repo: string
  itemKey: string
}) {
  const [open, setOpen] = useState<string | null>(null)
  const content = useItemFileContent(repo, itemKey, open)
  const files = ctx.changes.flatMap((change) => change.files)
  const name = ctx.subject?.command ?? ctx.subject?.id ?? 'step'
  return (
    <>
      {ctx.changesLoading ? (
        <p role="status" className="text-sm text-muted">Loading changed files…</p>
      ) : ctx.changesError ? (
        <ErrorNote>Changed files unavailable: {errorMessage(ctx.changesError)}</ErrorNote>
      ) : files.length === 0 ? (
        <p className="text-sm text-muted">No changed files are available for this review.</p>
      ) : (
        <div className="rounded-sm bg-canvas p-3 font-mono text-xs leading-relaxed">
          <p className="text-term-system"># {name} {ctx.kind.clarify ? 'Q&A Diff' : 'changes'}</p>
          <ul>
            {files.map((file, index) => (
              <li key={`${file.path}-${index}`} className="flex gap-3">
                <span className="w-3 text-term-tool">{file.status}</span>
                <button
                  type="button"
                  aria-label={`Open ${file.path}`}
                  title={file.path}
                  onClick={() => setOpen(file.path)}
                  className="min-w-0 flex-1 truncate text-left text-term-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-term-text"
                >
                  {file.path}
                </button>
                <span className="text-term-result tabular-nums">+{file.added ?? 0}</span>
                <span className="text-term-error tabular-nums">−{file.removed ?? 0}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <FileViewer path={open} content={content} onClose={() => setOpen(null)} />
    </>
  )
}

export function ReviewDocLink({ ctx, repo, itemKey }: { ctx: GateContext; repo: string; itemKey: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const content = useItemFileContent(repo, itemKey, open)
  if (!ctx.docPath) return null
  return (
    <div>
      <Button variant="secondary" size="sm" onClick={() => setOpen(ctx.docPath)}>
        Open {ctx.docPath.split('/').pop()} to review the {ctx.kind.title.toLowerCase()}
      </Button>
      <FileViewer path={open} content={content} onClose={() => setOpen(null)} />
    </div>
  )
}

export function Resolutions({ ctx }: { ctx: GateContext }) {
  if (ctx.eventsLoading) {
    return <p role="status" className="text-sm text-muted">Loading step summary…</p>
  }
  if (ctx.eventsError) {
    return <ErrorNote>Step summary unavailable: {errorMessage(ctx.eventsError)}</ErrorNote>
  }
  if (!ctx.messages.length) {
    return <p className="text-sm text-muted">The step left no summary.</p>
  }
  if (!ctx.kind.clarify) {
    return (
      <div className="rounded-sm border border-line bg-card p-3">
        <MarkdownContent text={ctx.messages[ctx.messages.length - 1]} />
      </div>
    )
  }
  return (
    <ol className="flex flex-col gap-2">
      {ctx.messages.map((message, index) => (
        <li key={index} className="flex gap-3 rounded-sm border border-line bg-card p-3">
          <span className="font-mono text-xs font-bold text-muted">Q{index + 1}</span>
          <MarkdownContent text={message} className="min-w-0 flex-1" />
        </li>
      ))}
    </ol>
  )
}

function Handoffs({ questions }: { questions: Pick<WorkflowQuestion, 'id' | 'question' | 'approver'>[] }) {
  if (!questions.length) return null
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-mono text-xs font-semibold uppercase">Handoffs</h3>
      <ul className="flex flex-col gap-2">
        {questions.map((handoff) => (
          <li key={handoff.id} className="rounded-sm border border-line bg-card p-3">
            <p className="text-sm whitespace-pre-wrap">{handoff.question}</p>
            {handoff.approver && <p className="mt-1 text-xs text-muted">Approver: {handoff.approver}</p>}
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Shared evidence and decision context for the execution banner and dashboard quick review. */
export function GateReviewDetails({ ctx, repo, itemKey }: { ctx: GateContext; repo: string; itemKey: string }) {
  const effects = gateReviewEffects(ctx.onReject, ctx.nextStep)
  return (
    <div className="mt-4 flex flex-col gap-4" {...tourTarget('gate-review')}>
      <section className="flex min-w-0 flex-col gap-3">
        <h3 className="font-mono text-xs font-semibold uppercase">Step summary</h3>
        <Resolutions ctx={ctx} />
        <ReviewDocLink ctx={ctx} repo={repo} itemKey={itemKey} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-mono text-xs font-semibold uppercase">Changed files</h3>
        <QaDiff ctx={ctx} repo={repo} itemKey={itemKey} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="font-mono text-xs font-semibold uppercase">Decision effects</h3>
        <p className="text-sm">{effects.approve}</p>
        {effects.reject && <p className="text-sm">{effects.reject}</p>}
      </section>
      <Handoffs questions={ctx.handoffs} />
    </div>
  )
}
