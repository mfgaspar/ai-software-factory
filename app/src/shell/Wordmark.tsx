import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'

/** "Compose Build": Archivo, links to the active project's dashboard. */
export function Wordmark({ to, className }: { to: string; className?: string }) {
  return (
    <Link
      to={to}
      className={cn('shrink-0 rounded-control font-sans text-base font-bold tracking-tight whitespace-nowrap text-ink', className)}
    >
      Compose Build
    </Link>
  )
}
