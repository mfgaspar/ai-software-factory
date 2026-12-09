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
  variant?: 'default' | 'segmented'
}

export const RadioGroupItem = forwardRef<HTMLButtonElement, RadioGroupItemProps>(function RadioGroupItem(
  { className, label, description, id, variant = 'default', ...props },
  ref,
) {
  const autoId = useId()
  const itemId = id ?? `radio-${autoId}`
  return (
    <div className={cn(variant === 'segmented' ? 'min-w-0 flex-1' : 'flex items-start gap-3')}>
      <RadioGroupPrimitive.Item
        ref={ref}
        id={itemId}
        aria-describedby={description ? `${itemId}-desc` : undefined}
        className={cn(
          variant === 'segmented'
            ? [
                'inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-control border border-line px-3 py-2 font-mono text-sm text-ink transition-tone',
                'hover:bg-paper-2 data-[state=checked]:border-ink data-[state=checked]:bg-ink data-[state=checked]:text-inverse',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink',
                'disabled:cursor-not-allowed disabled:opacity-60',
              ]
            : [
                'mt-0.5 inline-flex size-[1.125rem] shrink-0 items-center justify-center rounded-control border border-line-strong bg-card transition-tone',
                'hover:border-ink data-[state=checked]:border-ink disabled:cursor-not-allowed disabled:opacity-60',
              ],
          className,
        )}
        {...props}
      >
        <RadioGroupPrimitive.Indicator
          className={cn(
            'block size-2 rounded-[1px]',
            variant === 'segmented' ? 'bg-current' : 'bg-ink',
          )}
        />
        {variant === 'segmented' && <span>{label}</span>}
      </RadioGroupPrimitive.Item>
      {variant === 'default' && (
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
      )}
      {variant === 'segmented' && description && (
        <span id={`${itemId}-desc`} className="sr-only">
          {description}
        </span>
      )}
    </div>
  )
})
