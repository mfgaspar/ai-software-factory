import { Cross2Icon, PauseIcon, PlayIcon } from '@radix-ui/react-icons'
import { useMemo, useState } from 'react'
import type { RunEvent, StepChanges } from '@/api/types'
import { Button, IconButton, Panel, Terminal, Tip, Toggle, type TerminalLine } from '@/ui'
import { linesFor } from './logLines'
import type { StepCard } from './pipeline'

const FILE_STATUS: Record<string, string> = { A: 'Added', D: 'Deleted', M: 'Modified', R: 'Renamed' }

export function FileList({ changes, empty = 'No files changed.' }: { changes: StepChanges[]; empty?: string }) {
  const files = changes.flatMap((c) => c.files)
  if (!files.length) return <p className="font-mono text-xs text-muted">{empty}</p>
  return (
    <ul className="flex flex-col divide-y divide-line font-mono text-xs">
      {files.map((f, i) => (
        <li key={`${f.path}-${i}`} className="flex items-center gap-3 py-1.5">
          <Tip content={FILE_STATUS[f.status] ?? f.status}>
            <span className="w-4 shrink-0 font-bold text-ink">
              <span aria-hidden>{f.status}</span>
              <span className="sr-only">{FILE_STATUS[f.status] ?? f.status}</span>
            </span>
          </Tip>
          <span className="min-w-0 flex-1 truncate text-ink">{f.path}</span>
          <span className="shrink-0 text-positive-ink tabular-nums">+{f.added}</span>
          <span className="shrink-0 text-critical-ink tabular-nums">−{f.removed}</span>
        </li>
      ))}
    </ul>
  )
}

/** The step log (desktop): the step's events on the dark canvas, then its changed files. */
export function StepLog({
  card,
  events,
  live,
  loading,
  changes,
  onClose,
}: {
  card: StepCard
  events: RunEvent[]
  /** The run streams right now. */
  live: boolean
  loading: boolean
  changes: StepChanges[]
  onClose: () => void
}) {
  const execIds = useMemo(() => card.execs.map((e) => e.exec_id), [card.execs])
  const lines = useMemo(() => linesFor(events, execIds), [events, execIds])
  const [frozen, setFrozen] = useState<TerminalLine[] | null>(null)
  const shown = frozen ?? lines
  const buffered = frozen ? lines.length - frozen.length : 0
  const streaming = live
  const title = card.command ?? card.id
  // A running step has no engine on its record yet: take it from its engine_started event.
  const started = useMemo(() => {
    const ids = new Set(execIds)
    return [...events].reverse().find((e) => e.type === 'engine_started' && ids.has(e.exec_id))
  }, [events, execIds])
  const engine = card.engine ?? (started?.type === 'engine_started' ? started.engine : null)
  const model = card.model ?? (started?.type === 'engine_started' ? started.model : null)

  return (
    <Panel
      aria-label={`Step log: ${card.id}`}
      title="Step log"
      flush
      actions={
        <>
          {streaming && (
            <Toggle asChild pressed={!!frozen} onPressedChange={(on) => setFrozen(on ? lines : null)}>
              <Button size="sm" variant="secondary">
                {frozen ? <PlayIcon /> : <PauseIcon />}
                {frozen ? `Resume${buffered > 0 ? ` (${buffered} new)` : ''}` : 'Pause stream'}
              </Button>
            </Toggle>
          )}
          <IconButton aria-label="Close the step log" size="sm" onClick={onClose}>
            <Cross2Icon />
          </IconButton>
        </>
      }
    >
      <Terminal
        className="h-[420px] rounded-none"
        lines={shown}
        live={streaming && !frozen}
        label={`Log of ${card.id}`}
        emptyText={loading ? 'Loading the log…' : card.status === 'pending' ? 'Not run yet.' : 'No output for this step.'}
        header={
          <div className="flex min-w-0 items-center gap-3 font-semibold">
            <span className="truncate text-term-text">{title}</span>
            {card.command && <span className="truncate text-term-system">{card.id}</span>}
            <span className="truncate text-term-system">model {model ?? 'default'}</span>
            <span className="truncate text-term-system">agent {engine ?? '—'}</span>
          </div>
        }
      />
      <div className="border-t border-line p-4">
        <p className="mb-2 font-mono text-xs font-semibold text-muted uppercase">Changed files</p>
        <FileList changes={changes} />
      </div>
    </Panel>
  )
}
