import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import {
  forwardRef,
  isValidElement,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from 'react'
import { cn } from '@/lib/cn'

/** Mount once near the root (Providers does). */
export function TooltipProvider({ children, delayDuration = 300 }: { children: ReactNode; delayDuration?: number }) {
  return <TooltipPrimitive.Provider delayDuration={delayDuration}>{children}</TooltipPrimitive.Provider>
}

export const Tooltip = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

export const TooltipContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(function TooltipContent({ className, sideOffset = 6, children, ...props }, ref) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn('z-50 max-w-72 rounded-control bg-ink px-2.5 py-1.5 font-mono text-xs text-inverse', className)}
        {...props}
      >
        {children}
        <TooltipPrimitive.Arrow className="fill-ink" />
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
})

export interface TipProps {
  /** Tooltip text. When empty/undefined the child renders without a tooltip. */
  content?: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  children: ReactElement
}

/**
 * Simple tooltip around one element. Disabled controls don't fire pointer/focus events, so a
 * child with `disabled` is wrapped in a focusable span that carries the tooltip — this is how
 * role-gated actions explain themselves ("Approving needs the Tech lead role").
 */
export function Tip({ content, side = 'top', children }: TipProps) {
  if (content === undefined || content === null || content === '') return children
  const disabled = isValidElement<{ disabled?: boolean }>(children) && Boolean(children.props.disabled)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {disabled ? (
          <span tabIndex={0} className="inline-flex cursor-not-allowed rounded-control">
            {children}
          </span>
        ) : (
          children
        )}
      </TooltipTrigger>
      <TooltipContent side={side}>{content}</TooltipContent>
    </Tooltip>
  )
}
