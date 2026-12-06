import { ChevronDownIcon, ChevronRightIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import type { SessionItem } from '@/api/types'
import { Spinner } from '@/ui'

export type ActivityItem = Extract<SessionItem, { kind: 'activity' }>

const ICON = {
  done: { mark: '✓', label: 'Done', cls: 'text-positive-ink' },
  failed: { mark: '⚠', label: 'Failed', cls: 'text-critical' },
  skipped: { mark: '○', label: 'Skipped', cls: 'text-muted' },
} as const

function StepIcon({ state }: { state: ActivityItem['payload']['state'] }) {
  if (state === 'running') return <Spinner label="Running" />
  const { mark, label, cls } = ICON[state]
  return (
    <span role="img" aria-label={label} className={`w-3.5 text-center font-mono text-xs ${cls}`}>
      {mark}
    </span>
  )
}

/** Consecutive activity steps as one collapsible list: closed when all done, open while one runs. */
export function ActivityGroup({ items }: { items: ActivityItem[] }) {
  const [chosen, setChosen] = useState<boolean | null>(null)
  const running = items.find((i) => i.payload.state === 'running')
  const failed = items.some((i) => i.payload.state === 'failed')
  const open = chosen ?? !!running
  const count = `${items.length} ${items.length === 1 ? 'step' : 'steps'}`
  const summary = running ? `${count} · ${running.payload.label}` : failed ? `${count} · one failed` : count
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon
  return (
    <div className="rounded-control border border-line bg-card">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left font-mono text-xs text-muted"
      >
        <Chevron aria-hidden />
        {running && <Spinner />}
        <span className="truncate">{summary}</span>
      </button>
      {open && (
        <ul className="flex flex-col gap-1 border-t border-line px-3 py-2 text-sm">
          {items.map((i) => (
            <li key={i.id} className="flex items-start gap-2">
              <span className="mt-0.5">
                <StepIcon state={i.payload.state} />
              </span>
              <span>
                {i.payload.label}
                {i.payload.detail && <span className="ml-2 text-xs text-muted">{i.payload.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
