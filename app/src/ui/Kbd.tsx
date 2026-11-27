import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export function Kbd({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <kbd
      className={cn(
        'inline-flex min-w-5 items-center justify-center rounded-control border border-line-strong bg-card px-1.5 font-mono text-caption font-semibold text-ink',
        className,
      )}
      {...props}
    />
  )
}
