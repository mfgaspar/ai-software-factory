import type { EffectiveHook, WorkflowInput } from '@/api/types'
import { Badge, Panel } from '@/ui'

const show = (v: unknown) => (v === null || v === undefined ? '—' : v === '' ? '""' : typeof v === 'string' ? v : JSON.stringify(v))

/** The workflow's inputs: name, type, default, required, description. */
export function InputsPanel({ inputs }: { inputs: Record<string, WorkflowInput> }) {
  const entries = Object.entries(inputs ?? {})
  return (
    <Panel title={`Inputs (${entries.length})`} flush>
      {entries.length === 0 ? (
        <p className="p-4 text-sm text-muted">This workflow takes no inputs.</p>
      ) : (
        <ul aria-label="Workflow inputs" className="divide-y divide-line">
          {entries.map(([name, input]) => (
            <li key={name} className="flex flex-col gap-1 px-4 py-2.5">
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold text-ink">{name}</span>
                <Badge variant="outline">{input.type}</Badge>
                {input.required && <Badge className="font-bold">required</Badge>}
                {input.enum?.length ? <Badge>{input.enum.join(' | ')}</Badge> : null}
              </span>
              {!input.required && <span className="font-mono text-caption text-muted">default: {show(input.default)}</span>}
              {(input.description || input.prompt) && (
                <span className="line-clamp-3 text-xs text-muted">{input.description ?? input.prompt}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

/** Hooks that run around every step (tracking, built-ins and the workflow's own). */
export function HooksPanel({ hooks }: { hooks: EffectiveHook[] }) {
  if (!hooks?.length) return null
  return (
    <Panel title="Effective hooks" flush>
      <ul className="divide-y divide-line">
        {hooks.map((h) => (
          <li key={`${h.event}-${h.name}`} className="flex flex-col gap-0.5 px-4 py-2">
            <span className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <span className="font-bold text-ink">{h.name}</span>
              <span className="text-muted">{h.event}</span>
              {h.builtin && <Badge>builtin</Badge>}
            </span>
            <span className="text-xs text-muted">{h.description}</span>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
