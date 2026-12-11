import * as RadioGroupPrimitive from '@radix-ui/react-radio-group'
import { forwardRef, useId, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * Radio group (Radix: arrow keys move and select). Give it an aria-label or aria-labelledby.
 * Indicators are 4px-radius squares with a square dot: DESIGN.md reserves the circle for the avatar.
 */
export const RadioGroup = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Root>>(
  function RadioGroup({ className, ...props }, ref) {
    return <RadioGroupPrimitive.Root ref={ref} className={cn('flex flex-col gap-2', className)} {...props} />
  },
)

interface RadioItemBaseProps extends ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item> {
  label: ReactNode
  description?: ReactNode
}

export interface RadioGroupItemProps extends RadioItemBaseProps {
  /** `segmented` renders a compact button-like choice; prefer `SegmentedRadioItem` directly. */
  variant?: 'default' | 'segmented'
}

export const RadioGroupItem = forwardRef<HTMLButtonElement, RadioGroupItemProps>(function RadioGroupItem(
  { variant = 'default', ...props },
  ref,
) {
  return variant === 'segmented' ? <SegmentedRadioItem ref={ref} {...props} /> : <DefaultRadioItem ref={ref} {...props} />
})

const DefaultRadioItem = forwardRef<HTMLButtonElement, RadioItemBaseProps>(function DefaultRadioItem(
  { className, label, description, id, ...props },
  ref,
) {
  const autoId = useId()
  const itemId = id ?? `radio-${autoId}`
  return (
    <div className="flex items-start gap-3">
      <RadioGroupPrimitive.Item
        ref={ref}
        id={itemId}
        aria-describedby={description ? `${itemId}-desc` : undefined}
        className={cn(
          'mt-0.5 inline-flex size-[1.125rem] shrink-0 items-center justify-center rounded-control border border-control-edge bg-card transition-tone',
          'hover:border-ink data-[state=checked]:border-ink disabled:cursor-not-allowed disabled:opacity-60',
          className,
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="block size-2 rounded-[1px] bg-ink" />
      </RadioGroupPrimitive.Item>
      <div className="flex flex-col">
        <label htmlFor={itemId} className="font-mono text-sm text-ink">
          {label}
        </label>
        {description && (
          <span id={`${itemId}-desc`} className="text-xs text-muted">
            {description}
          </span>
        )}
      </div>
    </div>
  )
})

/** Compact button-like single choice; the description is announced but not shown. */
export const SegmentedRadioItem = forwardRef<HTMLButtonElement, RadioItemBaseProps>(function SegmentedRadioItem(
  { className, label, description, id, ...props },
  ref,
) {
  const autoId = useId()
  const itemId = id ?? `radio-${autoId}`
  return (
    <div className="min-w-0 flex-1">
      <RadioGroupPrimitive.Item
        ref={ref}
        id={itemId}
        aria-describedby={description ? `${itemId}-desc` : undefined}
        className={cn(
          'inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-control border border-line px-3 py-2 font-mono text-sm text-ink transition-tone',
          'hover:bg-paper-2 data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=checked]:text-inverse',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
          'disabled:cursor-not-allowed disabled:opacity-60',
          className,
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="block size-2 rounded-[1px] bg-current" />
        <span>{label}</span>
      </RadioGroupPrimitive.Item>
      {description && (
        <span id={`${itemId}-desc`} className="sr-only">
          {description}
        </span>
      )}
    </div>
  )
})
