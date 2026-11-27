import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area'
import { forwardRef, type ComponentPropsWithoutRef, type Ref, type UIEventHandler } from 'react'
import { cn } from '@/lib/cn'

export interface ScrollAreaProps extends ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root> {
  /** Ref to the scrolling viewport (for auto-scroll). */
  viewportRef?: Ref<HTMLDivElement>
  onViewportScroll?: UIEventHandler<HTMLDivElement>
  /** 'light' (default) or 'dark' scrollbar thumb for the canvas. */
  tone?: 'light' | 'dark'
}

export const ScrollArea = forwardRef<HTMLDivElement, ScrollAreaProps>(function ScrollArea(
  { className, children, viewportRef, onViewportScroll, tone = 'light', ...props },
  ref,
) {
  const thumb = tone === 'dark' ? 'bg-term-system/50' : 'bg-ink/25'
  return (
    <ScrollAreaPrimitive.Root ref={ref} className={cn('relative overflow-hidden', className)} {...props}>
      <ScrollAreaPrimitive.Viewport
        ref={viewportRef}
        onScroll={onViewportScroll}
        className="size-full rounded-[inherit]"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      {(['vertical', 'horizontal'] as const).map((o) => (
        <ScrollAreaPrimitive.Scrollbar
          key={o}
          orientation={o}
          className={cn('flex touch-none p-0.5 select-none', o === 'vertical' ? 'w-2.5' : 'h-2.5 flex-col')}
        >
          <ScrollAreaPrimitive.Thumb className={cn('relative flex-1 rounded-sm', thumb)} />
        </ScrollAreaPrimitive.Scrollbar>
      ))}
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  )
})
