import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'

/**
 * The Compose Build name and Automate tag link to the project list.
 */
export function Wordmark({
  to,
  className,
}: {
  to: string
  className?: string
}) {
  return (
    <Link
      to={to}
      aria-label="Compose Build"
      className={cn(
        'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-control whitespace-nowrap text-ink',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="font-sans text-base font-bold tracking-tight"
      >
        Compose Build
      </span>
      <span
        aria-hidden="true"
        className="inline-flex items-center rounded-sm bg-brand-accent px-2 py-0.5 font-mono text-xs font-semibold text-brand-inverse"
      >
        Automate
      </span>
    </Link>
  )
}
