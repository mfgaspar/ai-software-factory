import * as Collapsible from '@radix-ui/react-collapsible'
import {
  ChatBubbleIcon,
  CheckCircledIcon,
  ChevronDownIcon,
  CircleIcon,
  ExclamationTriangleIcon,
} from '@radix-ui/react-icons'
import { errorMessage } from '@/api/client'
import { useBrainstorm, useClarity } from '@/api/queries'
import { ClarityDocuments } from '@/features/foundation/ClarityDocuments'
import { FoundationSplitPane } from '@/features/foundation/FoundationSplitPane'
import { BrainstormPanel } from '@/features/project-new/BrainstormPanel'
import { ClarityPanel } from '@/features/project-new/ClarityPanel'
import { isRunning } from '@/features/project-new/clarity'
import type { BrainstormStatus } from '@/api/types'
import { cn } from '@/lib/cn'
import { Spinner, Tip } from '@/ui'

function stepActivity(stepId: string | null | undefined): string | null {
  if (!stepId) return null
  const normalized = stepId.toLowerCase().replace(/[_.]/g, '-')
  if (normalized.includes('question')) return 'Reviewing grouped questions'
  if (normalized.includes('validat')) return 'Validating foundation documents'
  if (normalized.includes('draft') || normalized.includes('generat') || normalized.includes('write')) {
    return 'Drafting project documents'
  }
  if (normalized.includes('design-summary')) return 'Checking the approved design summary'
  if (normalized.includes('commit') || normalized.includes('save')) return 'Saving foundation changes'
  if (normalized.includes('merge') || normalized.includes('publish')) return 'Publishing approved foundation changes'
  if (normalized.includes('talk') || normalized.includes('conversation')) return 'Discussing the design'
  if (normalized.includes('check')) return 'Checking foundation coverage'
  const words = normalized.split('-').filter(Boolean)
  const readable = words.join(' ')
  return readable ? `Working on ${readable}` : null
}

type Tone = 'neutral' | 'info' | 'positive' | 'attention' | 'critical'
interface Stage {
  /** A short, scannable state for the chip. */
  label: string
  tone: Tone
  /** The longer explanation, one line each: a tooltip, and read out by screen readers. */
  detail?: string | Array<string | null | undefined> | null
  busy?: boolean
}

const TONE_CHIP: Record<Tone, string> = {
  neutral: 'bg-neutral-tint text-ink',
  info: 'bg-info-tint text-info-ink',
  positive: 'bg-positive-tint text-positive-ink',
  attention: 'bg-attention-tint text-attention-ink',
  critical: 'bg-critical-surface text-critical-ink',
}

function StageIcon({ stage }: { stage: Stage }) {
  if (stage.busy) return <Spinner />
  const icon = 'size-3.5 shrink-0'
  switch (stage.tone) {
    case 'positive':
      return <CheckCircledIcon aria-hidden="true" className={icon} />
    case 'attention':
      return <ChatBubbleIcon aria-hidden="true" className={icon} />
    case 'critical':
      return <ExclamationTriangleIcon aria-hidden="true" className={icon} />
    default:
      return <CircleIcon aria-hidden="true" className={icon} />
  }
}

function detailLines(stage: Stage): string[] {
  const lines = Array.isArray(stage.detail) ? stage.detail : [stage.detail]
  return lines.filter((line): line is string => !!line)
}

function StageItem({
  name,
  stage,
  current,
  live = false,
}: {
  name: string
  stage: Stage
  current: boolean
  live?: boolean
}) {
  const lines = detailLines(stage)
  const chip = (
    <span
      tabIndex={lines.length ? 0 : undefined}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm px-2 py-0.5 font-mono text-xs font-semibold whitespace-nowrap',
        TONE_CHIP[stage.tone],
      )}
    >
      <StageIcon stage={stage} />
      {stage.label}
    </span>
  )
  return (
    <li
      aria-current={current ? 'step' : undefined}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-sm border px-2.5 py-1.5',
        current ? 'border-line-strong bg-paper' : 'border-line bg-card',
      )}
    >
      <span className="text-sm font-semibold">{name}</span>
      <span
        role={live ? 'status' : undefined}
        aria-live={live ? 'polite' : undefined}
        aria-atomic={live ? 'true' : undefined}
        className="inline-flex items-center"
      >
        <Tip
          content={lines.length ? <span className="flex flex-col gap-1">{lines.map((line) => <span key={line}>{line}</span>)}</span> : undefined}
          side="bottom"
        >
          {chip}
        </Tip>
        {lines.map((line) => (
          <span key={line} className="sr-only">{line}</span>
        ))}
      </span>
    </li>
  )
}

function brainstormState(
  data: BrainstormStatus | undefined,
  isError: boolean,
  reviewStarted: boolean,
): Stage {
  if (isError) return { label: 'Unavailable', tone: 'critical', detail: 'Could not load Brainstorm status.' }
  if (!data) return { label: 'Checking…', tone: 'neutral', busy: true }
  const run = data.active_run
  if (run?.status === 'paused') {
    return { label: 'Your turn', tone: 'attention', detail: 'The architect agent is waiting for your reply.' }
  }
  if (run && isRunning(run.status)) {
    return { label: 'Agent replying', tone: 'info', busy: true, detail: 'The architect agent is writing its reply.' }
  }
  if (run?.status === 'failed') {
    return { label: 'Turn failed', tone: 'critical', detail: 'Send a message in the conversation to retry it.' }
  }
  if (data.cleared) {
    return { label: 'Not started', tone: 'neutral', detail: 'Send an opening message to start a new brainstorm.' }
  }
  if (reviewStarted) return { label: 'Complete', tone: 'positive', detail: 'The design summary is approved.' }
  if (data.summary.exists) return { label: 'Draft', tone: 'neutral', detail: 'The design summary is not approved yet.' }
  return { label: 'Not started', tone: 'neutral', detail: 'Describe what you want to build to start.' }
}

function reviewState({
  fidelityRun,
  handoffFailed,
  handoffReason,
  summaryApproved,
  cleared,
  loading,
  error,
  message,
  detail,
}: {
  fidelityRun: { status: string } | null | undefined
  handoffFailed: boolean
  handoffReason?: string
  summaryApproved: boolean
  cleared: boolean
  loading: boolean
  error: boolean
  message: string | null
  detail: string | null
}): Stage {
  const explain = [message, detail]
  if (fidelityRun?.status === 'paused') return { label: 'Your input', tone: 'attention', detail: explain }
  if (fidelityRun && isRunning(fidelityRun.status)) return { label: 'Running', tone: 'info', busy: true, detail: explain }
  if (fidelityRun?.status === 'completed') return { label: 'Complete', tone: 'positive', detail: explain }
  if (fidelityRun?.status === 'failed') return { label: 'Failed', tone: 'critical', detail: explain }
  if (fidelityRun?.status === 'aborted') return { label: 'Stopped', tone: 'neutral', detail: explain }
  if (handoffFailed) {
    return { label: 'Couldn’t start', tone: 'critical', detail: message ? explain : [handoffReason] }
  }
  if (error) return { label: 'Unavailable', tone: 'critical', detail: explain }
  if (loading) return { label: 'Checking…', tone: 'neutral', busy: true, detail: explain }
  if (!summaryApproved || cleared) {
    return { label: 'Waiting', tone: 'neutral', detail: 'Starts after approving the design summary.' }
  }
  return { label: 'Idle', tone: 'neutral', detail: explain }
}

export function FidelityFoundationActivity({
  repo,
  variant,
}: {
  repo: string
  variant: 'header' | 'workspace'
}) {
  const brainstorm = useBrainstorm(repo)
  const clarity = useClarity(repo)
  const run = clarity.data?.active_run
  const fidelityRun = run && (run.workflow_id === 'clarity' || run.workflow_id === 'clarity-validate') ? run : null
  const handoff = brainstorm.data?.automatic_handoff
  const handoffFailed = handoff?.status === 'failed'
  const summaryApproved = brainstorm.data?.summary.status === 'approved' && !brainstorm.data.summary.revising
  const reviewStarted = summaryApproved || Boolean(fidelityRun) || handoffFailed
  if (variant === 'workspace' && !fidelityRun && !handoffFailed) return null

  let message: string | null = null
  let detail: string | null = null
  let busy = false

  if (fidelityRun?.status === 'paused') {
    message = 'Your input is needed'
    detail = 'Answer the grouped questions in the Brainstorm conversation to continue.'
  } else if (fidelityRun && isRunning(fidelityRun.status)) {
    busy = true
    message = fidelityRun.workflow_id === 'clarity-validate'
      ? 'Validating the Fidelity Foundation'
      : 'Building the Fidelity Foundation'
    detail = stepActivity(fidelityRun.current_step_id)
  } else if (fidelityRun?.status === 'completed') {
    message = fidelityRun.workflow_id === 'clarity-validate'
      ? 'Fidelity Foundation validation is complete.'
      : 'Fidelity Foundation work is complete.'
  } else if (fidelityRun?.status === 'failed') {
    message = 'The Fidelity Foundation run failed.'
    detail = fidelityRun.error || null
  } else if (fidelityRun?.status === 'aborted') {
    message = 'The Fidelity Foundation run was stopped.'
  } else if (handoffFailed) {
    message = 'The Fidelity Foundation could not start automatically.'
    detail = handoff?.reason
  } else if (variant === 'header' && brainstorm.isError) {
    message = 'Could not load Brainstorm status.'
    detail = errorMessage(brainstorm.error)
  } else if (variant === 'header' && !brainstorm.data) {
    message = 'Checking workflow status.'
  } else if (variant === 'header' && !summaryApproved) {
    message = 'Starts after approving the design summary.'
  } else if (variant === 'header' && clarity.isError) {
    message = 'Could not load Fidelity Review status.'
    detail = errorMessage(clarity.error)
  } else if (variant === 'header' && !clarity.data) {
    message = 'Checking Fidelity Review status.'
  } else if (variant === 'header' && fidelityRun) {
    message = 'Fidelity Review status is unavailable.'
  } else if (variant === 'header') {
    message = 'Fidelity Review is not currently running.'
  } else {
    return null
  }

  const status = message && (
    <div role="status" aria-live="polite" aria-atomic="true" className="flex items-start gap-2">
      {busy && <span aria-hidden="true" className="mt-0.5"><Spinner /></span>}
      <div className="flex flex-col gap-1">
        <p className="font-medium">{message}</p>
        {detail && <p className="text-sm text-muted">{detail}</p>}
      </div>
    </div>
  )

  if (variant === 'header') {
    const brainstormStage = brainstormState(brainstorm.data, brainstorm.isError, reviewStarted)
    const reviewStage = reviewState({
      fidelityRun,
      handoffFailed,
      handoffReason: handoff?.reason,
      summaryApproved,
      cleared: !!brainstorm.data?.cleared,
      loading: !brainstorm.data || !clarity.data,
      error: brainstorm.isError || clarity.isError,
      message,
      detail,
    })
    const brainstormCurrent = Boolean(brainstorm.data) && !reviewStarted
    return (
      <section aria-label="Fidelity Foundation" className="flex min-w-0 shrink-0">
        <ol aria-label="Project stages" className="flex flex-wrap items-center gap-2">
          <StageItem name="Brainstorm" stage={brainstormStage} current={brainstormCurrent} />
          <li aria-hidden="true" className="hidden h-px w-6 bg-line-strong sm:block" />
          <StageItem name="Fidelity Review" stage={reviewStage} current={reviewStarted} live />
        </ol>
      </section>
    )
  }

  return (
    <section
      aria-label="Fidelity Foundation"
      className="flex flex-col gap-2 rounded-sm border border-line-strong bg-paper p-4"
    >
      <h2 className="text-heading font-semibold">Fidelity Foundation</h2>
      {status}
    </section>
  )
}

export function FidelityFoundationWorkspace({
  repo,
  showActivity = true,
}: {
  repo: string
  showActivity?: boolean
}) {
  return (
    <FoundationSplitPane
      repo={repo}
      conversation={
        <div className="flex min-w-0 flex-col gap-4 xl:min-h-0 xl:flex-1">
          {showActivity && <FidelityFoundationActivity repo={repo} variant="workspace" />}
          <BrainstormPanel repo={repo} fill />
          <Collapsible.Root defaultOpen={false} className="rounded-sm border border-line bg-card">
            <Collapsible.Trigger
              aria-label="Fidelity Foundation actions"
              className="group flex min-h-12 w-full items-center justify-between gap-3 px-4 py-2 text-left font-mono text-xs font-semibold tracking-wider uppercase hover:bg-paper focus-visible:bg-paper"
            >
              Validate and merge
              <ChevronDownIcon aria-hidden="true" className="shrink-0 transition-transform group-data-[state=open]:rotate-180" />
            </Collapsible.Trigger>
            <Collapsible.Content className="border-t border-line">
              <ClarityPanel
                repo={repo}
                title=""
                aria-label="Fidelity Foundation actions"
                className="rounded-none border-0"
                bodyClassName="flex flex-col gap-5"
                showDocuments={false}
              />
            </Collapsible.Content>
          </Collapsible.Root>
        </div>
      }
      documents={<ClarityDocuments repo={repo} />}
    />
  )
}
