import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronDownIcon, GearIcon } from '@radix-ui/react-icons'
import { type ReactNode, useState } from 'react'
import { Link } from 'react-router-dom'
import type { AuditEntry } from '@/api/types'
import { cn } from '@/lib/cn'
import { projectPath } from '@/shell/format'
import { Avatar, Badge, IconButton, Table, Th, THead, Tip } from '@/ui'
import { type DetailField, detailFields, summary } from './describe'
import { absoluteTime, actionLabel, isSystemActor, relativeTime, shortId, SYSTEM_ACTOR_LABEL } from './meta'

export interface AuditEntriesProps {
  entries: AuditEntry[]
  /** Repo id → name. */
  repoNames: Record<string, string>
}

function Actor({ entry }: { entry: AuditEntry }) {
  if (isSystemActor(entry.actor_id)) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm border border-line bg-paper-2 text-muted [&_svg]:size-3.5"
        >
          <GearIcon />
        </span>
        <Tip content={SYSTEM_ACTOR_LABEL[entry.actor_id]}>
          <span className="truncate font-mono text-xs text-muted">
            {entry.actor_name}
            <span className="sr-only"> (system)</span>
          </span>
        </Tip>
      </span>
    )
  }
  return (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={entry.actor_name} size="sm" />
      <Tip content={entry.actor_id}>
        <span className="truncate text-sm text-ink">{entry.actor_name}</span>
      </Tip>
    </span>
  )
}

function Time({ ts }: { ts: string }) {
  return (
    <Tip content={absoluteTime(ts)}>
      <time dateTime={ts} tabIndex={0} className="font-mono text-xs whitespace-nowrap text-ink tabular-nums">
        {relativeTime(ts)}
      </time>
    </Tip>
  )
}

/** The action in words, and under it what it was about (the raw action code is in the detail). */
function Action({ entry }: { entry: AuditEntry }) {
  const about = summary(entry)
  return (
    <span className="flex min-w-0 flex-col">
      <span className="text-sm text-ink">{actionLabel(entry.action)}</span>
      {about && (
        <span className="truncate text-xs text-muted" title={about}>
          {about}
        </span>
      )}
    </span>
  )
}

function WorkItem({ entry, repo }: { entry: AuditEntry; repo: string | null }) {
  if (!entry.work_item_id) return <span className="text-muted">—</span>
  if (!repo) return <span className="font-mono text-xs">{entry.work_item_id}</span>
  return (
    <Link
      to={projectPath(repo, `items/${encodeURIComponent(entry.work_item_id)}`)}
      className="font-mono text-xs font-semibold text-ink underline decoration-line-strong underline-offset-2 hover:decoration-ink"
    >
      {entry.work_item_id}
    </Link>
  )
}

function Run({ id }: { id: string | null }) {
  if (!id) return <span className="text-muted">—</span>
  return (
    <Tip content={id}>
      <span tabIndex={0} className="font-mono text-xs text-ink">
        {shortId(id)}
      </span>
    </Tip>
  )
}

function Result({ result }: { result: string }) {
  return result === 'denied' ? (
    <Badge variant="critical">Denied</Badge>
  ) : (
    <span className="font-mono text-xs text-muted">{result}</span>
  )
}

function FieldValue({ field }: { field: DetailField }) {
  switch (field.kind) {
    case 'list':
      return (
        <span className="flex flex-wrap gap-1">
          {(field.value as string[]).map((v) => (
            <Badge key={v} variant="outline" className="font-normal">
              {v}
            </Badge>
          ))}
        </span>
      )
    case 'quote':
      return (
        <blockquote className="border-l-2 border-line-strong pl-3 text-sm whitespace-pre-wrap text-ink">
          {field.value}
        </blockquote>
      )
    case 'code':
      return <span className="font-mono text-xs break-all text-ink">{field.value}</span>
    default:
      return <span className="text-sm break-words text-ink">{field.value}</span>
  }
}

function Fields({ rows, className }: { rows: { key: string; label: string; value: ReactNode }[]; className?: string }) {
  return (
    <dl className={cn('grid grid-cols-[minmax(7rem,max-content)_1fr] gap-x-4 gap-y-1.5', className)}>
      {rows.map((r) => (
        <div key={r.key} className="contents">
          <dt className="pt-0.5 text-xs text-muted">{r.label}</dt>
          <dd className="min-w-0">{r.value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** The expanded entry: what was recorded, in words; who, when and where; and the raw JSON. */
function Detail({ entry, repo }: { entry: AuditEntry; repo: string | null }) {
  const [raw, setRaw] = useState(false)
  const fields = detailFields(entry)
  const denied = entry.result === 'denied'
  const mono = (v: string) => <span className="font-mono text-xs break-all text-ink">{v}</span>
  const context = [
    { key: 'when', label: 'When', value: <span className="text-sm text-ink">{absoluteTime(entry.ts)}</span> },
    {
      key: 'who',
      label: 'Who',
      value: (
        <span className="text-sm text-ink">
          {entry.actor_name}
          {entry.actor_id !== entry.actor_name && (
            <span className="ml-2 font-mono text-xs text-muted">{entry.actor_id}</span>
          )}
        </span>
      ),
    },
    (repo || entry.repo_id) && { key: 'repo', label: 'Project', value: mono(repo ?? entry.repo_id!) },
    entry.work_item_id && { key: 'item', label: 'Work item', value: <WorkItem entry={entry} repo={repo} /> },
    entry.run_id && { key: 'run', label: 'Run', value: mono(entry.run_id) },
    { key: 'action', label: 'Action code', value: mono(entry.action) },
    { key: 'id', label: 'Entry', value: mono(entry.id) },
  ].filter(Boolean) as { key: string; label: string; value: ReactNode }[]
  return (
    <div className="flex flex-col gap-3 pt-1">
      {denied && (
        <p className="text-sm text-critical-ink">
          The server refused this: {entry.actor_name} didn’t have the role it needs, so nothing changed.
        </p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <section aria-label="What was recorded" className="flex min-w-0 flex-col gap-2">
          <h4 className="text-caption font-semibold tracking-wide text-muted uppercase">What was recorded</h4>
          {fields.length ? (
            <Fields rows={fields.map((f) => ({ key: f.key, label: f.label, value: <FieldValue field={f} /> }))} />
          ) : (
            <p className="text-sm text-muted">Nothing beyond the action itself.</p>
          )}
        </section>
        <section aria-label="Context" className="flex min-w-0 flex-col gap-2">
          <h4 className="text-caption font-semibold tracking-wide text-muted uppercase">Context</h4>
          <Fields rows={context} />
        </section>
      </div>
      <Collapsible.Root open={raw} onOpenChange={setRaw}>
        <Collapsible.Trigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-muted hover:text-ink"
          >
            {raw ? 'Hide raw JSON' : 'Show raw JSON'}
            <ChevronDownIcon aria-hidden className={cn('size-3.5 transition-transform', raw && 'rotate-180')} />
          </button>
        </Collapsible.Trigger>
        <Collapsible.Content>
          <pre className="mt-2 max-h-64 overflow-auto rounded-sm bg-canvas p-3 font-mono text-xs whitespace-pre-wrap text-term-text">
            {JSON.stringify(entry, null, 2)}
          </pre>
        </Collapsible.Content>
      </Collapsible.Root>
    </div>
  )
}

/** Desktop: one table, each entry a <tbody> that expands to its detail JSON. */
export function AuditTable({ entries, repoNames }: AuditEntriesProps) {
  return (
    <Table aria-label="Audit entries" className="min-w-[1040px] table-fixed">
      <colgroup>
        <col className="w-[120px]" />
        <col className="w-[200px]" />
        <col />
        <col className="w-[160px]" />
        <col className="w-[100px]" />
        <col className="w-[130px]" />
        <col className="w-[90px]" />
        <col className="w-[52px]" />
      </colgroup>
      <THead>
        <tr>
          <Th>Time</Th>
          <Th>Person</Th>
          <Th>Action</Th>
          <Th>Project</Th>
          <Th>Work item</Th>
          <Th>Run</Th>
          <Th>Result</Th>
          <Th>
            <span className="sr-only">Details</span>
          </Th>
        </tr>
      </THead>
      {entries.map((e) => (
        <AuditRow key={e.id} entry={e} repo={e.repo_id ? (repoNames[e.repo_id] ?? null) : null} />
      ))}
    </Table>
  )
}

function AuditRow({ entry, repo }: { entry: AuditEntry; repo: string | null }) {
  const [open, setOpen] = useState(false)
  const denied = entry.result === 'denied'
  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <tbody className="border-b border-line" data-result={entry.result}>
        <tr className={cn('transition-tone hover:bg-paper', open && 'bg-paper')}>
          <td className={cn('border-l-2 border-l-transparent px-3 py-2.5 align-middle', denied && 'border-l-critical')}>
            <Time ts={entry.ts} />
          </td>
          <td className="px-3 py-2.5">
            <Actor entry={entry} />
          </td>
          <td className="px-3 py-2.5">
            <Action entry={entry} />
          </td>
          <td className="truncate px-3 py-2.5 font-mono text-xs">
            {repo ?? (entry.repo_id ? shortId(entry.repo_id) : <span className="text-muted">—</span>)}
          </td>
          <td className="px-3 py-2.5">
            <WorkItem entry={entry} repo={repo} />
          </td>
          <td className="px-3 py-2.5">
            <Run id={entry.run_id} />
          </td>
          <td className="px-3 py-2.5">
            <Result result={entry.result} />
          </td>
          <td className="px-2 py-2.5 text-right">
            <Collapsible.Trigger asChild>
              <IconButton aria-label={`Details of ${actionLabel(entry.action)}`} size="sm">
                <ChevronDownIcon className={cn('transition-transform', open && 'rotate-180')} />
              </IconButton>
            </Collapsible.Trigger>
          </td>
        </tr>
        <Collapsible.Content asChild>
          <tr className="bg-paper">
            <td colSpan={8} className="px-3 pb-3">
              <Detail entry={entry} repo={repo} />
            </td>
          </tr>
        </Collapsible.Content>
      </tbody>
    </Collapsible.Root>
  )
}

/** Phones: one card per entry. */
export function AuditCards({ entries, repoNames }: AuditEntriesProps) {
  return (
    <ul aria-label="Audit entries" className="flex flex-col gap-2">
      {entries.map((e) => (
        <AuditCard key={e.id} entry={e} repo={e.repo_id ? (repoNames[e.repo_id] ?? null) : null} />
      ))}
    </ul>
  )
}

function AuditCard({ entry, repo }: { entry: AuditEntry; repo: string | null }) {
  const [open, setOpen] = useState(false)
  const denied = entry.result === 'denied'
  return (
    <Collapsible.Root asChild open={open} onOpenChange={setOpen}>
      <li
        data-result={entry.result}
        className={cn('min-w-0 rounded-sm border border-line bg-card p-3', denied && 'border-l-2 border-l-critical')}
      >
        <div className="flex items-start justify-between gap-2">
          <Action entry={entry} />
          <Result result={entry.result} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Actor entry={entry} />
          <Time ts={entry.ts} />
        </div>
        <div className="mt-1 flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-muted">
            {repo && <span>{repo}</span>}
            {entry.work_item_id && <WorkItem entry={entry} repo={repo} />}
            {entry.run_id && <Run id={entry.run_id} />}
          </div>
          <Collapsible.Trigger asChild>
            <button
              type="button"
              aria-label={`Details of ${actionLabel(entry.action)}`}
              className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-1 px-2 font-mono text-xs font-semibold text-muted hover:text-ink"
            >
              {open ? 'Hide' : 'Detail'}
              <ChevronDownIcon aria-hidden className={cn('size-4 transition-transform', open && 'rotate-180')} />
            </button>
          </Collapsible.Trigger>
        </div>
        <Collapsible.Content className="mt-1 min-w-0">
          <Detail entry={entry} repo={repo} />
        </Collapsible.Content>
      </li>
    </Collapsible.Root>
  )
}
