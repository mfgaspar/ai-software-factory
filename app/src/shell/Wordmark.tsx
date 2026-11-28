import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'

/**
 * "Compose Build": Archivo, links to the active project's dashboard. `condensed` shows "CB"
 * under 1024 px (the tablet-width top bar); the link's name stays "Compose Build".
 */
export function Wordmark({ to, className, condensed = false }: { to: string; className?: string; condensed?: boolean }) {
  return (
    <Link
      to={to}
      aria-label={condensed ? 'Compose Build' : undefined}
      className={cn('shrink-0 rounded-control font-sans text-base font-bold tracking-tight whitespace-nowrap text-ink', className)}
    >
      {condensed ? (
        <>
          <span aria-hidden className="lg:hidden">
            CB
          </span>
          <span aria-hidden className="hidden lg:inline">
            Compose Build
          </span>
        </>
      ) : (
        'Compose Build'
      )}
    </Link>
  )
}
