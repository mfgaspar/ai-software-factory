import type { AuditEntry } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Panel, Tip } from '@/ui'
import { absoluteTime, auditNote, describeAudit, relativeTime } from './logLines'

/** The item's audit trail as a vertical timeline (newest first, as the server sends it). */
export function Activity({ audit, className }: { audit: AuditEntry[]; className?: string }) {
  return (
    <Panel title="Activity" className={className}>
      {audit.length === 0 ? (
        <p className="font-mono text-xs text-muted">Nothing recorded yet.</p>
      ) : (
        <ol className="relative flex flex-col gap-4 border-l border-line pl-4">
          {audit.map((a) => {
            const denied = a.result !== 'ok'
            const note = auditNote(a)
            return (
              <li key={a.id} className="relative">
                <span
                  aria-hidden
                  className={cn(
                    'absolute top-1.5 -left-[21px] size-2 rounded-[1px]',
                    denied ? 'bg-critical' : 'bg-ink',
                  )}
                />
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="text-sm font-semibold">{a.actor_name}</span>
                  <span className="text-sm">{describeAudit(a)}</span>
                  {denied && <Badge variant="critical">denied</Badge>}
                </div>
                {note && <p className="mt-0.5 text-sm text-muted">“{note}”</p>}
                <Tip content={absoluteTime(a.ts)}>
                  <time dateTime={a.ts} tabIndex={0} className="font-mono text-xs text-muted">
                    {relativeTime(a.ts)}
                  </time>
                </Tip>
              </li>
            )
          })}
        </ol>
      )}
    </Panel>
  )
}
