import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

/**
 * The content area under the top bar: the window's full width (16 px gutters on phones).
 * `fill` makes it exactly the window's remaining height on a desktop-sized window, so the
 * screen's own panes scroll (give them `Pane`) instead of the window. Smaller windows scroll.
 */
export function Page({ className, fill = false, children }: { className?: string; fill?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        'mx-auto w-full px-4 py-6 md:px-6 md:py-6 2xl:px-8',
        fill && 'desk:flex desk:h-full desk:min-h-0 desk:flex-col',
        className,
      )}
    >
      {children}
    </div>
  )
}

/** A part of a `fill` page that takes the leftover height and scrolls on its own. */
export const Pane = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(function Pane(
  { className, children, ...rest },
  ref,
) {
  return (
    <div ref={ref} {...rest} className={cn('min-w-0 desk:min-h-0 desk:flex-1 desk:overflow-y-auto', className)}>
      {children}
    </div>
  )
})

/** Loading fallback for lazily loaded screens. */
export function ScreenSkeleton() {
  return (
    <Page>
      <div role="status" aria-label="Loading" className="flex flex-col gap-4">
        <div aria-hidden className="h-8 w-64 animate-pulse rounded-sm bg-line" />
        <div aria-hidden className="h-40 w-full animate-pulse rounded-sm bg-line" />
        <div aria-hidden className="h-64 w-full animate-pulse rounded-sm bg-line" />
      </div>
    </Page>
  )
}
