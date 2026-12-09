import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** Inline critical message block (role="alert"). Use for recoverable errors inside panels. */
export function ErrorNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      role="alert"
      className={cn('rounded-sm bg-critical-surface px-3 py-2 text-sm text-critical-ink', className)}
    >
      {children}
    </p>
  )
}
