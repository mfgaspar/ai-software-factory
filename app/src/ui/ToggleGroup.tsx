import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/cn'

type SegmentedProps = Omit<
  ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Root>,
  'type' | 'value' | 'defaultValue' | 'onValueChange'
> & {
  value?: string
  defaultValue?: string
  onValueChange?: (value: string) => void
  /** Let the person clear the selection by clicking the active item. Default false. */
  allowEmpty?: boolean
}

/**
 * Segmented control (single choice) on Radix ToggleGroup. Hairline frame, ink fill for the
 * selected item. Give it an aria-label.
 *
 *   <ToggleGroup aria-label="Type" value={t} onValueChange={setT}>
 *     <ToggleGroupItem value="feature">Feature</ToggleGroupItem>
 *     <ToggleGroupItem value="bug">Bug</ToggleGroupItem>
 *   </ToggleGroup>
 */
export const ToggleGroup = forwardRef<HTMLDivElement, SegmentedProps>(function ToggleGroup(
  { className, onValueChange, allowEmpty = false, ...props },
  ref,
) {
  return (
    <ToggleGroupPrimitive.Root
      ref={ref}
      type="single"
      onValueChange={(v: string) => {
        if (v || allowEmpty) onValueChange?.(v)
      }}
      className={cn('inline-flex rounded-control border border-control-edge bg-card p-0.5', className)}
      {...props}
    />
  )
})

export const ToggleGroupItem = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof ToggleGroupPrimitive.Item>
>(function ToggleGroupItem({ className, ...props }, ref) {
  return (
    <ToggleGroupPrimitive.Item
      ref={ref}
      className={cn(
        'inline-flex min-h-9 items-center justify-center gap-2 rounded-sm px-4 font-mono text-xs font-bold text-muted transition-tone pointer-coarse:min-h-11',
        'hover:text-ink data-[state=on]:bg-ink data-[state=on]:text-inverse',
        'disabled:pointer-events-none disabled:opacity-60 [&_svg]:size-4',
        className,
      )}
      {...props}
    />
  )
})
