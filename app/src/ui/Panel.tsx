import { forwardRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Eyebrow } from './Eyebrow'

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  /** Shown as an Eyebrow in the header. */
  title?: ReactNode
  /** Right side of the header (buttons, badges). */
  actions?: ReactNode
  /** No body padding (for tables and terminals that run edge to edge). */
  flush?: boolean
  bodyClassName?: string
}

/** White card with a 1px hairline. No shadow: depth is the border. */
export const Panel = forwardRef<HTMLElement, PanelProps>(function Panel(
  { title, actions, flush = false, className, bodyClassName, children, ...props },
  ref,
) {
  return (
    <section ref={ref} className={cn('rounded-sm border border-line bg-card', className)} {...props}>
      {(title || actions) && (
        <header className="flex min-h-12 flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2">
          {title ? <Eyebrow as="h2">{title}</Eyebrow> : <span />}
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={cn(!flush && 'p-4', bodyClassName)}>{children}</div>
    </section>
  )
})
