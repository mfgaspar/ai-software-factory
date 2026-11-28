import { cn } from '@/lib/cn'
import type { SessionState } from '@/api/servers'

const tone: Record<SessionState, string> = {
  signed_in: 'bg-positive-ink',
  reconnecting: 'bg-attention-ink',
  not_needed: 'bg-positive-ink',
  signed_out: 'bg-attention-ink',
}

export const sessionLabel: Record<SessionState, string> = {
  signed_in: 'Signed in',
  reconnecting: 'Signed in · reconnecting',
  not_needed: 'No sign-in needed',
  signed_out: 'Signed out',
}

/** A small square signal of a server's sign-in (squares: circles are for avatars only). */
export function StatusDot({ session, className }: { session: SessionState; className?: string }) {
  return (
    <span
      role="img"
      aria-label={sessionLabel[session]}
      className={cn('inline-block size-2 shrink-0 rounded-[2px]', tone[session], className)}
    />
  )
}
