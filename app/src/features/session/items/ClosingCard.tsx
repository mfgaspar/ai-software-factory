import type { ReactNode } from 'react'
import type { SessionItem } from '@/api/types'
import { Badge, Button } from '@/ui'

type Closing = Extract<SessionItem, { kind: 'closing' }>

const NEXT: Record<'merge' | 'fix', string> = {
  merge: 'Next step: merge the documents.',
  fix: 'Next step: fix what failed, then Validate the documents again.',
}

/** What Fidelity Consolidation produced: documents (open in the rail), verdict, next step. */
export function ClosingCard({
  item,
  onOpenDocument,
  actions,
}: {
  item: Closing
  onOpenDocument?: (path: string) => void
  /** The next step's buttons (Merge, Validate). */
  actions?: ReactNode
}) {
  const { documents, verdict, next_step } = item.payload
  return (
    <section aria-label="Fidelity Consolidation finished" className="flex flex-col gap-3 rounded-control border border-ink bg-card p-4">
      <div className="flex items-center gap-2">
        <h3 className="font-mono text-sm font-bold">Fidelity Consolidation finished</h3>
        {verdict && <Badge variant={verdict === 'PASS' ? 'positive' : 'critical'}>{verdict}</Badge>}
      </div>
      {documents.length > 0 && (
        <ul className="flex flex-col gap-1">
          {documents.map((d) => (
            <li key={d.path} className="flex items-center gap-2">
              <Button size="sm" variant="ghost" className="font-normal" onClick={() => onOpenDocument?.(d.path)}>
                {d.path}
              </Button>
              <Badge variant={d.change === 'added' ? 'positive' : 'info'}>{d.change === 'added' ? 'Added' : 'Changed'}</Badge>
            </li>
          ))}
        </ul>
      )}
      {next_step && (
        <p data-next-step className="text-sm text-muted">
          {NEXT[next_step]}
        </p>
      )}
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </section>
  )
}
