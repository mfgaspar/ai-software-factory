import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

/** The standard content column under the top bar (1400 px, 16 px gutters on phones). */
export function Page({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('mx-auto w-full max-w-[1400px] px-4 py-6 md:px-6 md:py-8', className)}>{children}</div>
}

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
