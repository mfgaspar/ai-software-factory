import { DesktopIcon } from '@radix-ui/react-icons'
import { lazy, Suspense, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { stringify } from 'yaml'
import { errorMessage } from '@/api/client'
import { useServerWorkflow, useServerWorkflows } from '@/api/queries'
import type { WorkflowSummary } from '@/api/types'
import { cn } from '@/lib/cn'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import {
  Badge,
  Button,
  EmptyState,
  Eyebrow,
  Panel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Spinner,
  Tip,
  ToggleGroup,
  ToggleGroupItem,
} from '@/ui'
import { findStep, readableDefinition } from './graph'
import { HooksPanel, InputsPanel } from './InputsPanel'
import { StepInspector } from './StepInspector'
import { WorkflowGraph } from './WorkflowGraph'

const YamlEditor = lazy(() => import('./YamlEditor'))

export const READ_ONLY_REASON = "Editing workflows isn't in the server API yet"

type Mode = 'visual' | 'split' | 'yaml'
const MODES: { value: Mode; label: string }[] = [
  { value: 'visual', label: 'Visual Builder' },
  { value: 'split', label: 'Split View' },
  { value: 'yaml', label: 'YAML Editor' },
]
const PALETTE = ['+ Input', '+ if Block', '+ Build Automated Step', '+ gate', '+ do-while']

const sourceLabel = (s: string) => (s === 'builtin' ? 'built-in' : 'installed on the server')

/**
 * Screen 5: the workflow builder, a read-only viewer (/workflows). Workflows are the server's,
 * shared by every project; a project picks which one its features and bugs run (Project settings).
 */
export function WorkflowsScreen() {
  const isMobile = useIsMobile()
  if (isMobile) {
    return (
      <Page>
        <EmptyState
          icon={<DesktopIcon />}
          title="The workflow builder is on the desktop"
          description="Open it on a wider screen to see the workflows as a graph and as YAML."
        />
      </Page>
    )
  }
  return <WorkflowsDesktop />
}

function WorkflowsDesktop() {
  const [params, setParams] = useSearchParams()
  const list = useServerWorkflows()
  const workflows = list.data ?? []
  const mode: Mode = (['visual', 'split', 'yaml'] as const).find((m) => m === params.get('mode')) ?? 'split'
  const wanted = params.get('workflow')
  const workflowId =
    wanted ?? workflows.find((w) => w.id === 'automated')?.id ?? workflows.find((w) => !w.error)?.id ?? workflows[0]?.id
  const stepId = params.get('step')
  const detail = useServerWorkflow(workflowId)

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) next.delete(k)
          else next.set(k, v)
        }
        return next
      },
      { replace: true },
    )

  const definition = detail.data?.definition
  const yamlText = useMemo(
    () => (definition ? stringify(readableDefinition(definition), { lineWidth: 100 }) : ''),
    [definition],
  )
  const selected = definition ? findStep(definition.steps, stepId) : null
  const summary = workflows.find((w) => w.id === workflowId)

  return (
    <Page fill className="flex flex-col gap-4">
      <Breadcrumb trail={[{ label: 'Workflows' }]} />
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Eyebrow>Admin · Workflow builder</Eyebrow>
          <h1 className="flex flex-wrap items-center gap-3 text-heading font-semibold">
            <span className="truncate">{summary?.name ?? definition?.workflow.name ?? 'Workflows'}</span>
            <Badge variant="outline">Read-only</Badge>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <WorkflowSelect
            workflows={workflows}
            value={workflowId}
            loading={list.isPending}
            onChange={(id) => update({ workflow: id, step: null })}
          />
          <ToggleGroup aria-label="View" value={mode} onValueChange={(m) => update({ mode: m === 'split' ? null : m })}>
            {MODES.map((m) => (
              <ToggleGroupItem key={m.value} value={m.value}>
                {m.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Tip content={READ_ONLY_REASON}>
            <Button variant="primary" disabled>
              Save &amp; Publish
            </Button>
          </Tip>
        </div>
      </header>

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Quick add">
        <span className="mr-1 font-mono text-xs font-semibold text-muted">Quick add</span>
        {PALETTE.map((label) => (
          <Tip key={label} content={READ_ONLY_REASON}>
            <Button size="sm" variant="tertiary" disabled>
              {label}
            </Button>
          </Tip>
        ))}
        <span className="ml-auto font-mono text-xs text-muted">{READ_ONLY_REASON}.</span>
      </div>

      {list.isError ? (
        <Panel title="Can't load the workflows">
          <p className="font-mono text-sm text-critical-ink">{errorMessage(list.error)}</p>
        </Panel>
      ) : !workflowId && !list.isPending ? (
        <EmptyState title="No workflows" description="This server has no built-in or installed workflows." />
      ) : detail.isError ? (
        <Panel title="Can't load this workflow">
          <p className="font-mono text-sm text-critical-ink">{errorMessage(detail.error)}</p>
        </Panel>
      ) : !detail.data || !definition ? (
        <div role="status" aria-label="Loading the workflow" className="grid grid-cols-[1fr_360px] gap-4">
          <Skeleton className="h-[560px]" />
          <Skeleton className="h-[560px]" />
        </div>
      ) : (
        <>
          {summary?.error && (
            <p role="alert" className="rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
              {summary.error}
            </p>
          )}
          <div
            className={cn(
              'grid items-start gap-4 desk:min-h-0 desk:flex-1 desk:grid-rows-[minmax(0,1fr)] desk:items-stretch',
              mode === 'split' ? 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_340px]' : 'grid-cols-[minmax(0,1fr)_360px]',
            )}
          >
            {mode !== 'yaml' && (
              <Panel
                title="Execution graph"
                flush
                className="desk:flex desk:min-h-0 desk:flex-col"
                actions={<span className="font-mono text-xs text-muted">{definition.steps.length} top-level steps</span>}
                bodyClassName="h-[calc(100dvh-300px)] min-h-[480px] overflow-auto desk:h-auto desk:min-h-0 desk:flex-1"
              >
                <WorkflowGraph
                  steps={definition.steps}
                  selectedId={selected?.id ?? null}
                  onSelect={(id) => update({ step: id === selected?.id ? null : id })}
                />
              </Panel>
            )}
            {mode !== 'visual' && (
              <Panel
                title="YAML"
                flush
                className="desk:flex desk:min-h-0 desk:flex-col"
                actions={<span className="font-mono text-xs text-muted">schema {definition.schema_version}</span>}
                bodyClassName="h-[calc(100dvh-300px)] min-h-[480px] overflow-hidden rounded-b-sm bg-canvas desk:h-auto desk:min-h-0 desk:flex-1"
              >
                <Suspense
                  fallback={
                    <div className="flex h-full items-center justify-center gap-2 font-mono text-xs text-term-system">
                      <Spinner /> Loading the editor…
                    </div>
                  }
                >
                  <YamlEditor value={yamlText} highlightId={selected?.id ?? null} />
                </Suspense>
              </Panel>
            )}
            <div className="flex min-w-0 flex-col gap-4 desk:min-h-0 desk:overflow-y-auto">
              <StepInspector step={selected} workflow={detail.data} />
              <InputsPanel inputs={definition.inputs} />
              <HooksPanel hooks={detail.data.effective_hooks} />
            </div>
          </div>
        </>
      )}
    </Page>
  )
}

function WorkflowSelect({
  workflows,
  value,
  loading,
  onChange,
}: {
  workflows: WorkflowSummary[]
  value: string | undefined
  loading: boolean
  onChange: (id: string) => void
}) {
  const current = workflows.find((w) => w.id === value)
  return (
    <Select value={value} onValueChange={onChange} disabled={loading || !workflows.length}>
      <SelectTrigger aria-label="Workflow" className="w-[340px]">
        {current ? (
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate">{current.name}</span>
            <span className="shrink-0 text-muted">v{current.version}</span>
          </span>
        ) : (
          <SelectValue placeholder={loading ? 'Loading…' : 'Choose a workflow'} />
        )}
      </SelectTrigger>
      <SelectContent>
        {workflows.map((w) => (
          <SelectItem key={w.id} value={w.id} disabled={!!w.error}>
            <span className="flex items-center gap-2">
              <span>{w.name}</span>
              <span className="text-muted">v{w.version}</span>
              <span className="text-muted">· {sourceLabel(w.source)}</span>
              {w.shadowed && <span className="text-muted">· shadowed</span>}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export default WorkflowsScreen
