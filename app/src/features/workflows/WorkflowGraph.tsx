import { useEffect, useRef, type ReactNode } from 'react'
import type { WorkflowStepDef } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge } from '@/ui'
import { branchesOf, isExpression, typeLabel } from './graph'

export interface WorkflowGraphProps {
  steps: WorkflowStepDef[]
  selectedId: string | null
  onSelect: (id: string) => void
}

/**
 * The workflow's steps as a vertical connected graph: sequential edges down the spine, `if`
 * branches indented on a dashed branch edge, `do-while` bodies in a loop frame with a back-edge.
 * Pure CSS/SVG; every node is a button that fills the Step Inspector.
 */
export function WorkflowGraph({ steps, selectedId, onSelect }: WorkflowGraphProps) {
  const ref = useRef<HTMLDivElement>(null)
  // Keep the selected node in view (a step chosen from the URL, or after switching views).
  useEffect(() => {
    if (!selectedId) return
    const node = ref.current?.querySelector<HTMLElement>(`[data-step-id="${selectedId.replace(/["\\]/g, "\\$&")}"]`)
    node?.scrollIntoView({ block: 'nearest' })
  }, [selectedId])
  return (
    <div ref={ref} className="min-w-[340px] p-4 md:p-6">
      <Terminal label="start" />
      <Edge />
      <StepList steps={steps} selectedId={selectedId} onSelect={onSelect} label="Workflow steps" />
      <Edge />
      <Terminal label="end" />
    </div>
  )
}

function StepList({ steps, label, ...rest }: WorkflowGraphProps & { label: string }) {
  if (!steps.length) return <p className="py-2 font-mono text-xs text-muted">No steps</p>
  return (
    <ol aria-label={label} className="flex flex-col">
      {steps.map((step, i) => (
        <li key={step.id} className="flex flex-col">
          {i > 0 && <Edge />}
          <StepBlock step={step} {...rest} />
        </li>
      ))}
    </ol>
  )
}

function StepBlock({ step, selectedId, onSelect }: { step: WorkflowStepDef } & Omit<WorkflowGraphProps, 'steps'>) {
  const node = <StepNode step={step} selected={selectedId === step.id} onSelect={onSelect} />
  if (step.type === 'do-while') {
    return (
      <div className="relative rounded-sm border border-dashed border-line-strong bg-paper/60 p-3 pr-12 pb-8">
        {node}
        <Edge />
        <StepList steps={step.steps ?? []} selectedId={selectedId} onSelect={onSelect} label={`Loop body of ${step.id}`} />
        <BackEdge condition={step.condition} max={step.max_iterations} />
      </div>
    )
  }
  const branches = branchesOf(step)
  if (!branches.length) return node
  return (
    <div className="flex flex-col">
      {node}
      {branches.map((b) => (
        <div key={b.key} className="relative ml-6 flex flex-col border-l-2 border-dashed border-info-ink/40 pt-2 pb-1 pl-5">
          <span
            aria-hidden
            className="absolute top-5 left-0 h-0.5 w-4 bg-info-ink/40"
          />
          <span className="mb-2 self-start rounded-sm bg-info-tint px-1.5 py-0.5 font-mono text-caption font-semibold text-info-ink uppercase">
            {b.key === 'then' ? 'then — when true' : 'else — when false'}
          </span>
          <StepList
            steps={b.steps}
            selectedId={selectedId}
            onSelect={onSelect}
            label={`${b.key === 'then' ? 'Then' : 'Else'} branch of ${step.id}`}
          />
        </div>
      ))}
    </div>
  )
}

const TYPE_TONE: Record<string, string> = {
  command: 'bg-neutral-tint text-ink',
  prompt: 'bg-neutral-tint text-ink',
  shell: 'bg-canvas text-term-text',
  gate: 'bg-attention-tint text-attention-ink',
  if: 'bg-info-tint text-info-ink',
  'do-while': 'bg-ink text-inverse',
  workflow: 'bg-positive-tint text-positive-ink',
}

function StepNode({ step, selected, onSelect }: { step: WorkflowStepDef; selected: boolean; onSelect: (id: string) => void }) {
  const kind = typeLabel(step.type)
  return (
    <button
      type="button"
      data-step-id={step.id}
      aria-pressed={selected}
      aria-label={`${kind} step ${step.id}`}
      onClick={() => onSelect(step.id)}
      className={cn(
        'flex w-full max-w-[480px] flex-col gap-1.5 rounded-sm border bg-card px-3 py-2.5 text-left transition-tone',
        'hover:border-ink/50',
        selected ? 'border-ink ring-1 ring-ink' : 'border-line-strong',
        step.type === 'gate' && !selected && 'border-attention-ink/40',
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span
          className={cn(
            'shrink-0 rounded-sm px-1.5 py-0.5 font-mono text-caption font-bold tracking-wider uppercase',
            TYPE_TONE[step.type] ?? 'bg-neutral-tint text-ink',
          )}
        >
          {kind}
        </span>
        <span className="truncate font-mono text-sm font-bold text-ink">{step.id}</span>
      </span>
      <NodeBody step={step} />
      <NodeBadges step={step} />
    </button>
  )
}

function Mono({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('block truncate font-mono text-xs text-ink', className)}>{children}</span>
}

function NodeBody({ step }: { step: WorkflowStepDef }) {
  switch (step.type) {
    case 'command':
      return (
        <>
          <Mono>{step.command}</Mono>
          {step.input?.args && <Mono className="text-muted">args: {step.input.args}</Mono>}
        </>
      )
    case 'prompt':
      return <Mono className="text-muted">{step.prompt}</Mono>
    case 'shell':
      return <Mono className="text-muted">$ {firstLine(step.run)}</Mono>
    case 'if':
      return <Mono className="text-info-ink">{oneLine(step.condition)}</Mono>
    case 'gate':
      return (
        <>
          <span className="line-clamp-2 text-xs text-muted">{step.message}</span>
          <span className="flex flex-wrap items-center gap-1.5">
            {step.options.map((o) => (
              <Badge key={o} variant="outline">
                {o}
              </Badge>
            ))}
            <Badge variant="attention">on_reject: {step.on_reject}</Badge>
          </span>
        </>
      )
    case 'do-while':
      return (
        <>
          <Mono className="text-muted">while {oneLine(step.condition)}</Mono>
          <span className="font-mono text-xs text-ink">max_iterations: {step.max_iterations}</span>
        </>
      )
    case 'workflow':
      return <Mono>calls {step.workflow}</Mono>
    default:
      return null
  }
}

function NodeBadges({ step }: { step: WorkflowStepDef }) {
  const s = step as WorkflowStepDef & { model?: string | null; engine?: string | null }
  const items: ReactNode[] = []
  if (s.model) items.push(<Badge key="model" variant={isExpression(s.model) ? 'info' : 'neutral'}>model: {s.model}</Badge>)
  if (s.engine) items.push(<Badge key="engine">engine: {s.engine}</Badge>)
  if (step.continue_on_error) items.push(<Badge key="coe" variant="attention">continue_on_error</Badge>)
  if (!items.length) return null
  return <span className="flex flex-wrap gap-1.5">{items}</span>
}

const firstLine = (s: string) => s.split('\n').find((l) => l.trim() && !l.trim().startsWith('#'))?.trim() ?? s.trim()
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** A sequential edge: a short line with an arrowhead, under the node's type tag. */
function Edge() {
  return (
    <svg aria-hidden width="12" height="20" viewBox="0 0 12 20" className="ml-[18px] shrink-0 text-line-strong">
      <line x1="6" y1="0" x2="6" y2="15" stroke="currentColor" strokeWidth="1.5" />
      <path d="M2 13 L6 19 L10 13" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  )
}

function Terminal({ label }: { label: string }) {
  return (
    <span className="ml-1.5 self-start rounded-sm border border-line px-2 py-0.5 font-mono text-caption font-semibold tracking-wider text-muted uppercase">
      {label}
    </span>
  )
}

/** The loop's back-edge on the right of its frame: from the last body step up to the header. */
function BackEdge({ condition, max }: { condition: string; max: number }) {
  return (
    <>
      <div aria-hidden className="pointer-events-none absolute top-6 right-3 bottom-8 w-5" title={`repeat while ${condition}`}>
        <div className="absolute inset-y-0 right-0 left-1 rounded-r-md border-2 border-l-0 border-ink/45" />
        <svg width="10" height="10" viewBox="0 0 10 10" className="absolute -top-[4px] -left-1 text-ink/60">
          <path d="M9 1 L1 5 L9 9" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </div>
      <span className="absolute right-3 bottom-2 font-mono text-caption whitespace-nowrap text-muted">
        repeats while true, at most {max}×
      </span>
    </>
  )
}
