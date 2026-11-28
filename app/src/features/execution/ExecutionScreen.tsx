import { ChevronRightIcon, CodeIcon } from '@radix-ui/react-icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import type { RunDetail, WorkItem, WorkItemDetail } from '@/api/types'
import { cn } from '@/lib/cn'
import { medium } from '@/lib/motion'
import { formatUsd, projectPath } from '@/shell/format'
import { Page, ScreenSkeleton } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import { Badge, Button, EmptyState, Panel, StatusBadge } from '@/ui'
import { Activity } from './Activity'
import { BranchChip, DiffValue, Metric, ReasonCallout } from './parts'
import { Evidence } from './Evidence'
import { GateBanner, gateContext, useGateDecision } from './GateBanner'
import { ItemActions } from './ItemActions'
import { gatePassed } from './logLines'
import { MobileExecution } from './MobileExecution'
import { activeCard, allCards } from './pipeline'
import { StepLog } from './StepLog'
import { Stepper } from './Stepper'
import { TraceabilitySheet } from './TraceabilitySheet'
import { useExecution, type Execution } from './useExecution'

const PRIORITY: Record<string, string> = { P0: 'P0 — Critical', P1: 'P1 — High', P2: 'P2 — Normal' }

/** A run waiting for clarity answers or a brainstorm message: answered in the project setup. */
function WaitingElsewhere({ repo, item }: { repo: string; item: WorkItem }) {
  const kind = item.waiting_for?.kind
  return (
    <div role="status" className="rounded-sm border border-attention-ink bg-attention-tint px-4 py-3">
      <p className="font-mono text-xs font-bold text-attention-ink uppercase">Waiting · {kind}</p>
      <p className="mt-1 text-sm">
        {item.reason ?? 'The run waits for input.'}{' '}
        {kind === 'message' ? 'Brainstorm messages' : 'Clarity questions'} are answered in the project setup.
      </p>
      <Button asChild size="sm" variant="secondary" className="mt-3">
        <Link to={projectPath(repo, 'setup')}>Open the project setup</Link>
      </Button>
    </div>
  )
}

function Header({
  repo,
  item,
  run,
  passed,
  onTrace,
}: {
  repo: string
  item: WorkItemDetail
  run: RunDetail | undefined
  passed: boolean
  onTrace?: () => void
}) {
  const meta: [string, string][] = [
    ['type', item.type],
    ['priority', PRIORITY[item.priority] ?? item.priority],
    ['agent', item.engine],
    ['start', item.start_mode],
    ['created', `${item.created_by} · ${new Date(item.created_at).toLocaleDateString('en-GB', { dateStyle: 'medium' })}`],
    ...(item.source_key ? ([['source', `${item.source} · ${item.source_key}`]] as [string, string][]) : []),
  ]
  return (
    <header className="flex flex-col gap-4">
      <nav aria-label="Breadcrumb">
        <ol className="flex items-center gap-1.5 font-mono text-xs text-muted">
          <li>
            <Link to={projectPath(repo)} className="hover:text-ink hover:underline">
              {repo}
            </Link>
          </li>
          <li aria-hidden>
            <ChevronRightIcon />
          </li>
          <li aria-current="page" className="text-ink">
            {item.key}
          </li>
        </ol>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-sm font-bold">{item.key}</span>
            <StatusBadge status={item.status} />
            {passed && <Badge variant="positive">HITL Gate Passed</Badge>}
            <BranchChip item={item} />
          </div>
          <h1 className="text-display font-semibold break-words">{item.title}</h1>
          <dl className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs">
            {meta.map(([k, v]) => (
              <div key={k} className="flex gap-1.5">
                <dt className="text-muted">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex flex-col items-end gap-4">
          <div className="flex gap-8">
            <Metric label="Total cost">{formatUsd(item.cost_usd)}</Metric>
            <Metric label="Total diff">
              <DiffValue item={item} />
            </Metric>
          </div>
          <ItemActions
            repo={repo}
            item={item}
            run={run}
            extra={
              onTrace && (
                <Button size="sm" variant="secondary" onClick={onTrace}>
                  <CodeIcon /> View Traceability JSON
                </Button>
              )
            }
          />
        </div>
      </div>
    </header>
  )
}

function Desktop({ repo, x }: { repo: string; x: Execution }) {
  const item = x.item.data!
  const run = x.run.data
  const reduce = useReducedMotion()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [closed, setClosed] = useState(false)
  const [traceOpen, setTraceOpen] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  // A clicked step's log comes into view (the stepper can be taller than the window).
  useEffect(() => {
    if (selectedId) logRef.current?.scrollIntoView?.({ block: 'start', behavior: reduce ? 'auto' : 'smooth' })
  }, [selectedId, reduce])
  const cards = allCards(x.groups)
  const active = activeCard(x.groups)
  const autoId = !closed && active?.status === 'running' ? active.id : null
  const shownId = selectedId ?? autoId
  const shown = shownId ? (cards.find((c) => c.id === shownId) ?? null) : null
  const atGate = item.waiting_for?.kind === 'gate'
  const waitingStep = atGate ? (item.waiting_for?.step_id ?? null) : null
  const ctx = useMemo(
    () => gateContext(item, run?.waiting, x.groups, x.events, x.changesByExec),
    [item, run?.waiting, x.groups, x.events, x.changesByExec],
  )
  const decision = useGateDecision(repo, item.key, x.stream.reconnect)
  const completed = item.status === 'completed' && !!item.scores
  const passed = gatePassed(x.events, item.audit)
  const stepChanges = shown
    ? shown.execs.map((e) => x.changesByExec.get(e.exec_id)).filter((c): c is NonNullable<typeof c> => !!c)
    : []

  return (
    <Page className="flex flex-col gap-6">
      <Header repo={repo} item={item} run={run} passed={passed} onTrace={item.run_id ? () => setTraceOpen(true) : undefined} />
      {!atGate && <ReasonCallout item={item} />}
      {atGate && <GateBanner ctx={ctx} decision={decision} />}
      {item.waiting_for && !atGate && <WaitingElsewhere repo={repo} item={item} />}

      <Panel
        title="Pipeline"
        actions={
          item.progress ? (
            <span className="font-mono text-xs text-muted tabular-nums">
              step {item.progress.step} of {item.progress.of}
              {item.current_step ? ` · ${item.current_step}` : ''}
            </span>
          ) : undefined
        }
      >
        {x.run.isPending && item.run_id ? (
          <p className="font-mono text-xs text-muted">Loading the run…</p>
        ) : cards.length === 0 ? (
          <p className="font-mono text-xs text-muted">Not started: the pipeline appears once the run starts.</p>
        ) : (
          <Stepper
            groups={x.groups}
            selectedId={shown?.id ?? null}
            waitingStep={waitingStep}
            onSelect={(c) => {
              setSelectedId(c.id)
              setClosed(false)
            }}
          />
        )}
      </Panel>

      <div className={cn('grid items-start gap-6', completed && 'lg:grid-cols-[minmax(0,1fr)_360px]')}>
        <div ref={logRef} className="flex min-w-0 scroll-mt-20 flex-col gap-6">
          <AnimatePresence initial={false} mode="popLayout">
            {shown && (
              <motion.div
                key={shown.id}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? undefined : { opacity: 0, y: 8 }}
                transition={medium}
              >
                <StepLog
                  card={shown}
                  events={x.events}
                  live={x.live && x.stream.live}
                  loading={x.eventsLoading}
                  changes={stepChanges}
                  onClose={() => {
                    setSelectedId(null)
                    setClosed(true)
                  }}
                />
              </motion.div>
            )}
          </AnimatePresence>
          <Activity audit={item.audit ?? []} />
        </div>
        {completed && item.scores && (
          <aside aria-label="Verification evidence">
            <Evidence scores={item.scores} />
          </aside>
        )}
      </div>

      {item.run_id && (
        <TraceabilitySheet open={traceOpen} onOpenChange={setTraceOpen} runId={item.run_id} events={x.events} />
      )}
    </Page>
  )
}

/** Screens 4 and 4b: execution detail (/p/:repo/items/:key). */
export function ExecutionScreen() {
  const { repo = '', key = '' } = useParams()
  const mobile = useIsMobile()
  const x = useExecution(repo, key, { stream: !mobile })

  if (x.item.isPending) return <ScreenSkeleton />
  if (x.item.isError || !x.item.data) {
    return (
      <Page className="max-w-[640px]">
        <EmptyState
          title={`Can't load ${key}`}
          description={errorMessage(x.item.error)}
          action={
            <Button asChild variant="secondary">
              <Link to={projectPath(repo)}>Back to the queue</Link>
            </Button>
          }
        />
      </Page>
    )
  }
  return mobile ? <MobileExecution repo={repo} x={x} /> : <Desktop repo={repo} x={x} />
}

export default ExecutionScreen
