import { useState } from 'react'
import { errorMessage } from '@/api/client'
import { useItemFileContent, useItemFiles } from '@/api/queries'
import type { ChangedFile, FileChangeStatus, StepChanges } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, type BadgeVariant, Panel, Skeleton, Tip } from '@/ui'
import { FileViewer } from './FileViewer'

const STATUS: Record<FileChangeStatus, { label: string; letter: string; variant: BadgeVariant }> = {
  A: { label: 'Added', letter: 'A', variant: 'positive' },
  M: { label: 'Modified', letter: 'M', variant: 'info' },
  D: { label: 'Deleted', letter: 'D', variant: 'critical' },
  R: { label: 'Renamed', letter: 'R', variant: 'neutral' },
  C: { label: 'Copied', letter: 'C', variant: 'neutral' },
  T: { label: 'Type changed', letter: 'T', variant: 'neutral' },
}

function Counts({ file }: { file: ChangedFile }) {
  if (file.added === null && file.removed === null) return <span className="text-muted">binary</span>
  return (
    <>
      <span className="text-positive-ink">+{file.added ?? 0}</span>{' '}
      <span className="text-critical-ink">−{file.removed ?? 0}</span>
    </>
  )
}

/** The files a work item changed; a click shows the file's content (read-only). */
export function ChangedFiles({
  repo,
  itemKey,
  live,
  step,
}: {
  repo: string
  itemKey: string
  live: boolean
  step?: { id: string; executions: StepChanges[]; loading: boolean; error: unknown }
}) {
  const files = useItemFiles(repo, itemKey, { live })
  const [open, setOpen] = useState<string | null>(null)
  const data = files.data
  const stepFiles =
    step?.executions.flatMap((execution) =>
      execution.files.map((file) => ({ execution, file })),
    ) ?? []
  const totals = step
    ? {
        files: new Set(stepFiles.map(({ file }) => file.path)).size,
        added: step.executions.reduce((sum, execution) => sum + execution.summary.added, 0),
        removed: step.executions.reduce((sum, execution) => sum + execution.summary.removed, 0),
      }
    : data?.totals
  const visiblePaths = step ? stepFiles.map(({ file }) => file.path) : (data?.files.map((file) => file.path) ?? [])
  const visibleOpen = open && visiblePaths.includes(open) ? open : null
  const content = useItemFileContent(repo, itemKey, visibleOpen)
  const where =
    step
      ? `${step.id} · step changes`
      : data?.source === 'worktree'
        ? `${data.branch} · its worktree, uncommitted edits included`
        : data?.source === 'branch'
          ? `${data.branch} · last commit`
          : undefined

  return (
    <Panel
      title={step ? `Changed files · ${step.id}` : 'Changed files'}
      aria-label="Changed files"
      actions={
        totals && totals.files > 0 ? (
          <span className="font-mono text-xs text-muted tabular-nums">
            {totals.files} {totals.files === 1 ? 'file' : 'files'} ·{' '}
            <span className="text-positive-ink">+{totals.added}</span>{' '}
            <span className="text-critical-ink">−{totals.removed}</span>
          </span>
        ) : undefined
      }
      bodyClassName="p-0"
    >
      {step?.error ? (
        <p role="alert" className="px-4 py-3 font-mono text-xs text-critical-ink">
          {errorMessage(step.error)}
        </p>
      ) : step?.loading ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : step && stepFiles.length === 0 ? (
        <p className="px-4 py-3 font-mono text-xs text-muted">This step recorded no file changes.</p>
      ) : !step && files.isError ? (
        <p role="alert" className="px-4 py-3 font-mono text-xs text-critical-ink">
          {errorMessage(files.error)}
        </p>
      ) : !step && !data ? (
        <div className="flex flex-col gap-2 p-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : step ? (
        <>
          {where && <p className="border-b border-line px-4 py-2 font-mono text-caption text-muted">{where}</p>}
          {step.executions.map((execution, index) => {
            const executionFiles = stepFiles.filter(({ execution: owner }) => owner.exec_id === execution.exec_id)
            if (executionFiles.length === 0) return null
            return (
              <div key={execution.exec_id}>
                {step.executions.length > 1 && (
                  <p className="border-b border-line bg-paper px-4 py-2 font-mono text-caption text-muted">
                    Attempt {execution.attempt}
                    {execution.iteration !== null ? ` · iteration ${execution.iteration}` : ''}
                  </p>
                )}
                <ul className="max-h-80 overflow-y-auto">
                  {executionFiles.map(({ file }) => <FileRow key={`${execution.exec_id}:${file.path}`} file={file} open={open} onOpen={setOpen} />)}
                </ul>
                {index < step.executions.length - 1 && <div className="border-t border-line" />}
              </div>
            )
          })}
        </>
      ) : data?.files.length === 0 ? (
        <p className="px-4 py-3 font-mono text-xs text-muted">
          {data?.source === null ? 'No changes yet: files appear once the item runs.' : 'No files changed yet.'}
        </p>
      ) : (
        <>
          {where && <p className="border-b border-line px-4 py-2 font-mono text-caption text-muted">{where}</p>}
          <ul className="max-h-80 overflow-y-auto">
            {data?.files.map((file) => <FileRow key={file.path} file={file} open={open} onOpen={setOpen} />)}
          </ul>
        </>
      )}
      <FileViewer path={visibleOpen} content={content} onClose={() => setOpen(null)} />
    </Panel>
  )
}

function FileRow({
  file,
  open,
  onOpen,
}: {
  file: ChangedFile
  open: string | null
  onOpen: (path: string) => void
}) {
  const s = STATUS[file.status] ?? STATUS.M
  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => onOpen(file.path)}
        aria-label={`${file.path}, ${s.label.toLowerCase()}`}
        className={cn(
          'flex w-full items-center gap-3 px-4 py-2 text-left transition-tone hover:bg-paper focus-visible:bg-paper',
          open === file.path && 'bg-paper',
        )}
      >
        <Tip content={s.label}>
          <Badge variant={s.variant} className="w-6 justify-center px-0">
            {s.letter}
          </Badge>
        </Tip>
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink" title={file.path}>
          {file.old_path ? (
            <>
              <span className="text-muted">{file.old_path} → </span>
              {file.path}
            </>
          ) : (
            file.path
          )}
        </span>
        <span className="shrink-0 font-mono text-xs tabular-nums">
          <Counts file={file} />
        </span>
      </button>
    </li>
  )
}
