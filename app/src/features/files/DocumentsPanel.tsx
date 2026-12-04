import { FileTextIcon, FileIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { errorMessage } from '@/api/client'
import { useDocumentContent, useDocuments } from '@/api/queries'
import type { DocumentGroup, ProjectDocument } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Panel, Skeleton } from '@/ui'
import { FileViewer, formatSize } from './FileViewer'

const GROUPS: { group: DocumentGroup; label: string }[] = [
  { group: 'project', label: 'Project' },
  { group: 'foundation', label: 'Foundation' },
  { group: 'attachment', label: 'Attached' },
]

const TEXT = /\.(md|markdown|txt|rst|adoc|csv|json|ya?ml|svg)$/i

/**
 * The project's documents as the brainstorm agent sees them (the clarity worktree, or the
 * default branch before there is one). The list is polled, so documents the agent writes or
 * someone attaches show up; those that appeared or changed since the page opened are marked.
 */
export function DocumentsPanel({ repo, className }: { repo: string; className?: string }) {
  const docs = useDocuments(repo)
  const [open, setOpen] = useState<string | null>(null)
  const openDoc = docs.data?.documents.find((d) => d.path === open)
  const content = useDocumentContent(repo, open, openDoc?.modified ?? undefined)
  // What each document looked like when the list first loaded: later ones are "new" / "updated".
  const [first, setFirst] = useState<Map<string, ProjectDocument> | null>(null)
  if (docs.data && first === null) setFirst(new Map(docs.data.documents.map((d) => [d.path, d])))
  const mark = (d: ProjectDocument): 'new' | 'updated' | null => {
    const was = first?.get(d.path)
    if (!first) return null
    if (!was) return 'new'
    // Read from the default branch there are no times: compare what both sides have.
    const changed = was.size !== d.size || (was.modified !== null && d.modified !== null && was.modified !== d.modified)
    return changed ? 'updated' : null
  }

  const list = docs.data?.documents ?? []
  return (
    <Panel
      title="Fidelity docs"
      aria-label="Project documents"
      className={cn('flex min-w-0 flex-col', className)}
      bodyClassName="min-h-0 flex-1 overflow-y-auto p-0"
      actions={docs.data ? <span className="font-mono text-xs text-muted tabular-nums">{list.length}</span> : undefined}
    >
      {docs.isError ? (
        <p role="alert" className="px-4 py-3 font-mono text-xs text-critical-ink">
          {errorMessage(docs.error)}
        </p>
      ) : !docs.data ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : list.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted">No documents yet. Attach files in the conversation.</p>
      ) : (
        <>
          <p className="border-b border-line px-4 py-2 font-mono text-caption text-muted">
            {docs.data.source === 'worktree' ? 'In the clarity worktree' : 'On the default branch'} · updates on its own
          </p>
          {GROUPS.map(({ group, label }) => {
            const rows = list.filter((d) => d.group === group)
            if (!rows.length) return null
            return (
              <section key={group} aria-label={label}>
                <h4 className="bg-paper px-4 py-1.5 font-mono text-caption font-semibold tracking-wider text-muted uppercase">
                  {label}
                </h4>
                <ul>
                  {rows.map((d) => {
                    const m = mark(d)
                    const Icon = TEXT.test(d.path) ? FileTextIcon : FileIcon
                    return (
                      <li key={d.path} className="border-b border-line last:border-b-0">
                        <button
                          type="button"
                          aria-label={d.path}
                          onClick={() => setOpen(d.path)}
                          className={cn(
                            'flex w-full items-center gap-2 px-4 py-2 text-left transition-tone hover:bg-paper focus-visible:bg-paper',
                            open === d.path && 'bg-paper',
                          )}
                        >
                          <Icon aria-hidden className="size-3.5 shrink-0 text-muted" />
                          <span className="flex min-w-0 flex-1 flex-col" title={d.path}>
                            <span className="truncate font-mono text-xs text-ink">{d.path.split('/').pop()}</span>
                            {d.path.includes('/') && (
                              <span className="truncate font-mono text-caption text-muted">
                                {d.path.slice(0, d.path.lastIndexOf('/'))}
                              </span>
                            )}
                          </span>
                          {m && <Badge variant={m === 'new' ? 'positive' : 'info'}>{m}</Badge>}
                          <span className="shrink-0 font-mono text-caption text-muted tabular-nums">{formatSize(d.size)}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            )
          })}
        </>
      )}
      <FileViewer path={open} content={content} onClose={() => setOpen(null)} />
    </Panel>
  )
}
