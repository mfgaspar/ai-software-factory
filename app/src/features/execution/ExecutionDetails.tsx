import { errorMessage } from '@/api/client'
import type { ModelPricing, RunDetail, RunStep, Tokens } from '@/api/types'
import { formatUsd } from '@/shell/format'
import { ErrorNote, Panel, Skeleton } from '@/ui'
import { formatDuration, type StepCard } from './pipeline'

const EMPTY_TOKENS: Tokens = { input: 0, output: 0, cache_read: 0, cache_write: 0 }

function sumTokens(executions: RunStep[]): Tokens {
  return executions.reduce(
    (total, execution) => ({
      input: total.input + execution.tokens.input,
      output: total.output + execution.tokens.output,
      cache_read: total.cache_read + execution.tokens.cache_read,
      cache_write: total.cache_write + execution.tokens.cache_write,
    }),
    EMPTY_TOKENS,
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="truncate text-right text-ink tabular-nums">{value}</dd>
    </div>
  )
}

function rate(pricing: ModelPricing | null | undefined, key: keyof ModelPricing): string {
  return pricing ? `${formatUsd(pricing[key])} / 1M tokens` : 'Unavailable'
}

function ExecutionRow({ card, execution }: { card: StepCard; execution: RunStep }) {
  return (
    <section
      role="group"
      aria-label={`Execution ${card.id}, attempt ${execution.attempt}`}
      className="rounded-sm border border-line p-3"
    >
      <header className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-mono text-xs font-semibold text-ink">{card.name || card.id}</h3>
        <span className="font-mono text-caption text-muted">
          Attempt {execution.attempt}
          {execution.iteration !== null ? ` · iteration ${execution.iteration}` : ''}
        </span>
      </header>
      <dl className="grid gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-2">
        <Metric label="Agent" value={execution.engine ?? 'Unavailable'} />
        <Metric label="Model" value={execution.model ?? 'Unavailable'} />
        <Metric label="Duration" value={formatDuration(execution.duration_ms)} />
        <Metric label="Reported cost" value={formatUsd(execution.cost_usd)} />
        <Metric label="Input tokens" value={execution.tokens.input.toLocaleString()} />
        <Metric label="Output tokens" value={execution.tokens.output.toLocaleString()} />
        <Metric label="Cache read tokens" value={execution.tokens.cache_read.toLocaleString()} />
        <Metric label="Cache write tokens" value={execution.tokens.cache_write.toLocaleString()} />
        <Metric label="Input rate (USD / million tokens)" value={rate(execution.pricing, 'input_per_million_usd')} />
        <Metric label="Output rate (USD / million tokens)" value={rate(execution.pricing, 'output_per_million_usd')} />
        <Metric label="Cache read rate (USD / million tokens)" value={rate(execution.pricing, 'cache_read_per_million_usd')} />
        <Metric label="Cache write rate (USD / million tokens)" value={rate(execution.pricing, 'cache_write_per_million_usd')} />
      </dl>
    </section>
  )
}

export function ExecutionDetails({
  run,
  cards,
  step,
  loading,
  error,
}: {
  run: RunDetail | undefined
  cards: StepCard[]
  step: StepCard | null
  loading: boolean
  error: unknown
}) {
  const entries = (step ? [step] : cards).flatMap((card) =>
    card.execs.map((execution) => ({ card, execution })),
  )
  const executions = entries.map(({ execution }) => execution)
  const tokens = step ? sumTokens(executions) : (run?.totals.tokens ?? EMPTY_TOKENS)
  const cost = step ? executions.reduce((total, execution) => total + execution.cost_usd, 0) : run?.totals.cost_usd ?? 0
  const durations = step
    ? executions.map((execution) => execution.duration_ms)
    : cards.map((card) => card.durationMs)
  const hasDuration = durations.some((duration) => duration !== null)
  const duration = hasDuration ? durations.reduce<number>((total, value) => total + (value ?? 0), 0) : null
  const hasMetrics =
    executions.length > 0 ||
    cost > 0 ||
    tokens.input > 0 ||
    tokens.output > 0 ||
    tokens.cache_read > 0 ||
    tokens.cache_write > 0

  return (
    <Panel title="Execution details" aria-label="Execution details">
      {loading ? (
        <div role="status" aria-label="Loading execution details" className="flex flex-col gap-2">
          <span>Loading execution details</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : error ? (
        <ErrorNote>{errorMessage(error)}</ErrorNote>
      ) : !run ? (
        <p role="status" className="font-mono text-xs text-muted">
          No run is available for this work item yet.
        </p>
      ) : !hasMetrics ? (
        <p role="status" className="font-mono text-xs text-muted">
          {step ? 'No usage metrics recorded for this step.' : 'No usage metrics recorded for this run.'}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          <div>
            <h3 className="mb-2 font-mono text-xs font-semibold text-ink">
              {step ? `Selected step: ${step.name || step.id}` : 'Selected run'}
            </h3>
            <dl className="grid gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-2">
              <Metric label={step ? 'Step time' : 'Total step time'} value={formatDuration(duration)} />
              <Metric label="Reported cost" value={formatUsd(cost)} />
              <Metric label="Input tokens" value={tokens.input.toLocaleString()} />
              <Metric label="Output tokens" value={tokens.output.toLocaleString()} />
              <Metric label="Cache read tokens" value={tokens.cache_read.toLocaleString()} />
              <Metric label="Cache write tokens" value={tokens.cache_write.toLocaleString()} />
            </dl>
          </div>
          {entries.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="font-mono text-xs font-semibold text-ink">
                {step ? 'Step executions' : 'Run executions'}
              </h3>
              {entries.map(({ card, execution }) => (
                <ExecutionRow key={execution.exec_id} card={card} execution={execution} />
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}
