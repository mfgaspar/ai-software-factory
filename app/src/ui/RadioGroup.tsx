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

export interface RadioGroupItemProps extends ComponentPropsWithoutRef<typeof RadioGroupPrimitive.Item> {
  label: ReactNode
  description?: ReactNode
}

export const RadioGroupItem = forwardRef<HTMLButtonElement, RadioGroupItemProps>(function RadioGroupItem(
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
          'mt-0.5 inline-flex size-[1.125rem] shrink-0 items-center justify-center rounded-control border border-line-strong bg-card transition-tone',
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
