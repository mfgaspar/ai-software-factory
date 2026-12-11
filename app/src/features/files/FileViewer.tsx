import { FileIcon } from '@radix-ui/react-icons'
import type { UseQueryResult } from '@tanstack/react-query'
import { useState } from 'react'
import { errorMessage } from '@/api/client'
import type { FileContent } from '@/api/types'
import { Sheet, SheetContent, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'
import { MarkdownContent } from '@/ui/MarkdownContent'

type FileView = 'markdown' | 'raw'

function isMarkdownFile(path: string | null): boolean {
  return /\.md$/i.test(path ?? '')
}

/** `12345` → `12.1 KB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const SOURCE: Record<string, string> = {
  worktree: 'as it is in the worktree',
  branch: 'as committed on the branch',
  base: 'as it was before (deleted since)',
  default_branch: 'as committed on the default branch',
}

/** Read-only text with line numbers. */
function Lines({ text }: { text: string }) {
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  const width = String(lines.length).length
  return (
    <pre aria-label="File content" className="min-w-max p-0 font-mono text-xs leading-5 text-term-text">
      {lines.map((line, i) => (
        <div key={i} className="flex">
          <span
            aria-hidden
            className="sticky left-0 shrink-0 bg-canvas pr-3 pl-4 text-right text-term-system select-none"
            style={{ width: `${width + 3}ch` }}
          >
            {i + 1}
          </span>
          <span className="pr-4 whitespace-pre">{line || ' '}</span>
        </div>
      ))}
    </pre>
  )
}

/**
 * A file's content in a side sheet, read-only. `path` null keeps it closed; `content` is the
 * query that reads it (a work item's changed file, or a project document).
 */
export function FileViewer({
  path,
  content,
  onClose,
}: {
  path: string | null
  content: UseQueryResult<FileContent>
  onClose: () => void
}) {
  const [selectedView, setSelectedView] = useState<{ path: string | null; view: FileView } | null>(null)
  const data = content.data
  const view = selectedView?.path === path
    ? selectedView.view
    : isMarkdownFile(path) ? 'markdown' : 'raw'
  const description = data
    ? `${formatSize(data.size)} · ${SOURCE[data.source] ?? data.source}`
    : content.isError
      ? "Couldn't read the file"
      : 'Loading…'
  return (
    <Sheet open={path !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent title={path ?? ''} description={description} width="min(960px, 92vw)">
        <div className="flex h-full min-h-0 flex-col">
          {content.isError ? (
            <p role="alert" className="m-5 rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
              {errorMessage(content.error)}
            </p>
          ) : !data ? (
            <div className="flex flex-col gap-2 p-5" role="status" aria-label="Loading the file">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-4 w-1/2" />
              <Skeleton className="h-4 w-3/4" />
            </div>
          ) : data.binary || data.text === null ? (
            <div className="flex flex-col items-center gap-2 p-10 text-center text-sm text-muted">
              <FileIcon aria-hidden className="size-6" />
              <p>This is a binary file ({formatSize(data.size)}); it can’t be shown as text.</p>
            </div>
          ) : (
            <>
              {data.truncated && (
                <p className="border-b border-line bg-attention-tint px-5 py-2 text-xs text-attention-ink">
                  Showing the first 512 KB of {formatSize(data.size)}.
                </p>
              )}
              {isMarkdownFile(path) ? (
                <Tabs
                  value={view}
                  onValueChange={(value) => setSelectedView({ path, view: value as FileView })}
                  className="flex min-h-0 flex-1 flex-col"
                >
                  <TabsList aria-label="File display" className="mx-5 mt-4 w-fit shrink-0">
                    <TabsTrigger value="markdown">Markdown</TabsTrigger>
                    <TabsTrigger value="raw">Raw content</TabsTrigger>
                  </TabsList>
                  <TabsContent value="markdown" className="min-h-0 flex-1 overflow-auto px-5 pt-4">
                    {data.text.trim() ? (
                      <MarkdownContent text={data.text} />
                    ) : (
                      <p className="text-sm text-muted">The file is empty.</p>
                    )}
                  </TabsContent>
                  <TabsContent value="raw" className="min-h-0 flex-1 overflow-auto bg-canvas py-3">
                    {data.text === '' ? (
                      <p className="px-4 font-mono text-xs text-term-system">The file is empty.</p>
                    ) : (
                      <Lines text={data.text} />
                    )}
                  </TabsContent>
                </Tabs>
              ) : (
                <div className="min-h-0 flex-1 overflow-auto bg-canvas py-3">
                  {data.text === '' ? (
                    <p className="px-4 font-mono text-xs text-term-system">The file is empty.</p>
                  ) : (
                    <Lines text={data.text} />
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
