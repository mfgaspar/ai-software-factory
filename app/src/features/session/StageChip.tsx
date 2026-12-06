import {
  ChatBubbleIcon,
  CheckCircledIcon,
  CircleIcon,
  ExclamationTriangleIcon,
} from '@radix-ui/react-icons'
import { cn } from '@/lib/cn'
import { Spinner, Tip } from '@/ui'

export type Tone = 'neutral' | 'info' | 'positive' | 'attention' | 'critical'
export interface Stage {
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

/** One step of a stepper: its name and a compact state chip (detail in a tooltip and for screen readers). */
export function StageItem({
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
