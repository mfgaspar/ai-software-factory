import * as ProgressPrimitive from '@radix-ui/react-progress'
import { cn } from '@/lib/cn'
import type { ProgressTone } from './StatusBadge'

export interface ProgressProps {
  /** 0..max; null/undefined renders indeterminate. */
  value?: number | null
  max?: number
  /** Accessible name; also shown above the bar unless hideLabel. */
  label: string
  /** Right-aligned text beside the label, e.g. "3/7". */
  valueText?: string
  hideLabel?: boolean
  tone?: ProgressTone
  className?: string
}

const tones = { ink: 'bg-ink', positive: 'bg-positive-ink', critical: 'bg-critical' }

/** Thin 4px bar (Radix Progress: role="progressbar" with aria-valuenow). */
export function Progress({ value, max = 100, label, valueText, hideLabel = false, tone = 'ink', className }: ProgressProps) {
  const pct = value == null ? null : Math.max(0, Math.min(100, (value / max) * 100))
  return (
    <div className={cn('flex flex-col gap-1', className)}>
      {!hideLabel && (
        <div className="flex items-baseline justify-between gap-2 font-mono text-xs">
          <span className="truncate text-muted">{label}</span>
          {valueText && <span className="tabular-nums text-ink">{valueText}</span>}
        </div>
      )}
      <ProgressPrimitive.Root
        value={value ?? null}
        max={max}
        aria-label={label}
        aria-valuetext={valueText}
        className="relative h-1 w-full overflow-hidden rounded-[1px] bg-line"
      >
        <ProgressPrimitive.Indicator
          className={cn('h-full transition-[width] duration-300 ease-standard', tones[tone], pct == null && 'w-1/3 animate-pulse')}
          style={pct == null ? undefined : { width: `${pct}%` }}
        />
      </ProgressPrimitive.Root>
    </div>
  )
}
