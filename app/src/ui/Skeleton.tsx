import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

/** Loading placeholder block. Hidden from assistive tech: announce loading elsewhere. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div aria-hidden className={cn('animate-pulse rounded-sm bg-line', className)} {...props} />
}
