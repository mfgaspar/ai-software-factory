import { motion, useReducedMotion } from 'motion/react'
import { cn } from '@/lib/cn'
import { medium } from '@/lib/motion'
import { formatUsd } from '@/shell/format'
import { Badge, StatusBadge } from '@/ui'
import { formatDuration, type StepCard, type StepGroup } from './pipeline'

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className="truncate text-ink tabular-nums">{value}</dd>
    </div>
  )
}

export function StepCardButton({
  card,
  selected,
  waiting,
  onSelect,
  disabled,
}: {
  card: StepCard
  selected: boolean
  /** The gate the run waits at. */
  waiting: boolean
  onSelect?: (card: StepCard) => void
  disabled?: boolean
}) {
  const reduce = useReducedMotion()
  const running = card.status === 'running'
  const label = card.command ?? card.type
  return (
    <button
      type="button"
      onClick={() => onSelect?.(card)}
      disabled={disabled}
      aria-current={selected ? 'step' : undefined}
      aria-label={`${card.id}, ${card.status}`}
      data-step={card.id}
      data-status={card.status}
      className={cn(
        'relative flex w-full flex-col gap-2 overflow-hidden rounded-sm border bg-card p-3 text-left font-mono text-xs transition-tone',
        'hover:bg-paper disabled:cursor-default disabled:hover:bg-card',
        selected ? 'border-ink' : 'border-line',
        waiting && 'border-attention-ink bg-attention-tint hover:bg-attention-tint',
        card.status === 'pending' && !selected && 'text-muted',
      )}
    >
      {running && !reduce && (
        <motion.span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-0.5 bg-info-ink"
          animate={{ opacity: [0.35, 1, 0.35] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
        />
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-ink">{card.id}</p>
          <p className="truncate text-muted">{label}</p>
        </div>
        <StatusBadge status={card.status} />
      </div>
      {card.gate && (
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline">type: gate</Badge>
          <Badge variant={waiting ? 'attention' : 'outline'}>on_reject: {card.gate.onReject}</Badge>
        </div>
      )}
      {card.loop && card.iterations !== null && card.iterations > 0 && (
        <Badge variant="outline" className="self-start">
          iteration {card.iterations}
          {card.maxIterations ? ` / ${card.maxIterations}` : ''}
        </Badge>
      )}
      {card.execs.length > 0 && card.status !== 'skipped' && (
        <dl className="grid gap-0.5">
          {card.type === 'command' && <Meta label="model" value={card.model ?? 'default'} />}
          {card.type === 'command' && <Meta label="agent" value={card.engine ?? '—'} />}
          <Meta label="time" value={formatDuration(card.durationMs)} />
          {card.costUsd > 0 && <Meta label="cost" value={formatUsd(card.costUsd)} />}
        </dl>
      )}
    </button>
  )
}

/** The pipeline: stage columns of step cards. Cards are buttons that open the step's log. */
export function Stepper({
  groups,
  selectedId,
  waitingStep,
  onSelect,
}: {
  groups: StepGroup[]
  selectedId: string | null
  waitingStep: string | null
  onSelect?: (card: StepCard) => void
}) {
  const reduce = useReducedMotion()
  return (
    <nav aria-label="Pipeline" className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(190px,1fr))]">
      {groups.map((g, i) => (
        <motion.section
          key={g.label}
          aria-label={g.label}
          className="flex min-w-0 flex-col gap-2"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ ...medium, delay: reduce ? 0 : i * 0.04 }}
        >
          <h3 className="border-b border-line pb-1.5 font-mono text-xs font-semibold tracking-wider text-ink uppercase">
            {g.label}
          </h3>
          <ol className="flex flex-col gap-2">
            {g.cards.map((c) => (
              <li key={c.id}>
                <StepCardButton
                  card={c}
                  selected={selectedId === c.id}
                  waiting={waitingStep === c.id}
                  onSelect={onSelect}
                />
              </li>
            ))}
          </ol>
        </motion.section>
      ))}
    </nav>
  )
}
