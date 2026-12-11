import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronDownIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import type { AuditEntry } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Panel } from '@/ui'
import { detailFields, summary } from '@/features/audit/describe'
import { absoluteTime, actionLabel, relativeTime, shortId } from '@/features/audit/meta'

function RecordedValue({ value, kind }: { value: string | string[]; kind: string }) {
  if (Array.isArray(value)) {
    return (
      <ul className="flex min-w-0 flex-wrap gap-1">
        {value.map((item, index) => (
          <li key={`${item}-${index}`} className="max-w-full rounded-sm border border-line px-2 py-0.5 text-xs break-words">
            {item}
          </li>
        ))}
      </ul>
    )
  }
  if (kind === 'quote') return <blockquote className="border-l-2 border-line-strong pl-3 text-sm whitespace-pre-wrap break-words">{value}</blockquote>
  if (kind === 'code') return <span className="font-mono text-xs break-all">{value}</span>
  return <span className="text-sm break-words">{value}</span>
}

function ActivityEntry({ entry }: { entry: AuditEntry }) {
  const [open, setOpen] = useState(false)
  const fields = detailFields(entry)
  const about = summary(entry)
  const denied = entry.result === 'denied'
  const action = actionLabel(entry.action)

  return (
    <Collapsible.Root open={open} onOpenChange={setOpen} asChild>
      <li className="relative min-w-0">
        <span
          aria-hidden
          className={cn(
            'absolute top-1.5 -left-[21px] size-2 rounded-[1px]',
            denied ? 'bg-critical' : 'bg-ink',
          )}
        />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="min-w-0 text-sm font-semibold break-words">{entry.actor_name}</span>
            <span className="min-w-0 text-sm break-words">{action}</span>
            <Badge variant={denied ? 'critical' : entry.result === 'ok' ? 'positive' : 'outline'}>
              {denied ? 'Denied' : entry.result}
            </Badge>
          </div>
          {about && <p className="text-xs text-muted break-words">{about}</p>}
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <time dateTime={entry.ts} className="font-mono text-xs text-muted">
              {relativeTime(entry.ts)}
            </time>
            {entry.work_item_id && (
              <span className="min-w-0 font-mono text-xs break-all">
                <span className="text-muted">Work item </span>{shortId(entry.work_item_id)}
              </span>
            )}
            {entry.run_id && (
              <span className="min-w-0 font-mono text-xs break-all">
                <span className="text-muted">Run </span>{shortId(entry.run_id)}
              </span>
            )}
          </div>
          <Collapsible.Trigger asChild>
            <button
              type="button"
              aria-label={`${open ? 'Hide' : 'Details of'} ${action}`}
              className="inline-flex min-h-11 items-center gap-1 self-start rounded-control pr-2 font-mono text-xs font-semibold text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              {open ? 'Hide details' : 'Details'}
              <ChevronDownIcon aria-hidden className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
            </button>
          </Collapsible.Trigger>
          <Collapsible.Content className="min-w-0 pt-1">
            <div className="flex min-w-0 flex-col gap-3">
              {denied && (
                <p className="text-sm text-critical-ink">
                  The server refused this: {entry.actor_name} didn’t have the role it needs, so nothing changed.
                </p>
              )}
              {fields.length > 0 && (
                <section aria-label="What was recorded" className="flex min-w-0 flex-col gap-2">
                  <h3 className="text-caption font-semibold tracking-wide text-muted uppercase">What was recorded</h3>
                  <dl className="grid min-w-0 grid-cols-[minmax(5rem,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                    {fields.map((field) => (
                      <div key={field.key} className="contents">
                        <dt className="pt-0.5 text-xs text-muted">{field.label}</dt>
                        <dd className="min-w-0"><RecordedValue value={field.value} kind={field.kind} /></dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              <section aria-label="Context" className="flex min-w-0 flex-col gap-2">
                <h3 className="text-caption font-semibold tracking-wide text-muted uppercase">Context</h3>
                <dl className="grid min-w-0 grid-cols-[minmax(5rem,max-content)_minmax(0,1fr)] gap-x-3 gap-y-1.5">
                  <div className="contents">
                    <dt className="text-xs text-muted">Who</dt>
                    <dd className="min-w-0 text-sm break-words">{entry.actor_name}</dd>
                  </div>
                  <div className="contents">
                    <dt className="text-xs text-muted">Result</dt>
                    <dd className="min-w-0 text-sm break-words">{entry.result}</dd>
                  </div>
                  <div className="contents">
                    <dt className="text-xs text-muted">When</dt>
                    <dd className="min-w-0 text-sm break-words">{absoluteTime(entry.ts)}</dd>
                  </div>
                  {entry.work_item_id && (
                    <div className="contents">
                      <dt className="text-xs text-muted">Work item</dt>
                      <dd className="min-w-0 font-mono text-xs break-all">{entry.work_item_id}</dd>
                    </div>
                  )}
                  {entry.run_id && (
                    <div className="contents">
                      <dt className="text-xs text-muted">Run</dt>
                      <dd className="min-w-0 font-mono text-xs break-all">{entry.run_id}</dd>
                    </div>
                  )}
                </dl>
              </section>
            </div>
          </Collapsible.Content>
        </div>
      </li>
    </Collapsible.Root>
  )
}

/** The item's audit trail as a vertical timeline (newest first, as the server sends it). */
export function Activity({ audit, className }: { audit: AuditEntry[]; className?: string }) {
  return (
    <Panel title="Activity" aria-label="Activity" className={className}>
      {audit.length === 0 ? (
        <p className="font-mono text-xs text-muted">Nothing recorded yet.</p>
      ) : (
        <ol className="relative flex min-w-0 flex-col gap-3 border-l border-line pl-4">
          {audit.map((entry) => <ActivityEntry key={entry.id} entry={entry} />)}
        </ol>
      )}
    </Panel>
  )
}
