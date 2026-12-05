import { useBrainstorm, useClarity } from '@/api/queries'
import { ClarityDocuments } from '@/features/foundation/ClarityDocuments'
import { BrainstormPanel } from '@/features/project-new/BrainstormPanel'
import { ClarityPanel } from '@/features/project-new/ClarityPanel'
import { isRunning } from '@/features/project-new/clarity'
import { Spinner } from '@/ui'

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
  if (!fidelityRun && !handoffFailed) return null

  let message: string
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
  } else {
    return null
  }

  const status = (
    <div role="status" aria-live="polite" aria-atomic="true" className="flex items-start gap-2">
      {busy && <span aria-hidden="true" className="mt-0.5"><Spinner /></span>}
      <div className="flex flex-col gap-1">
        <p className="font-medium">{message}</p>
        {detail && <p className="text-sm text-muted">{detail}</p>}
      </div>
    </div>
  )

  if (variant === 'header') {
    return (
      <section aria-label="Fidelity Foundation" className="flex flex-col gap-2">
        {status}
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
    <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_260px]">
      <div className="flex min-w-0 flex-col gap-4">
        {showActivity && <FidelityFoundationActivity repo={repo} variant="workspace" />}
        <BrainstormPanel repo={repo} fill />
        <ClarityPanel
          repo={repo}
          title="Validate and merge"
          aria-label="Fidelity Foundation actions"
          showDocuments={false}
        />
      </div>
      <ClarityDocuments repo={repo} />
    </div>
  )
}
