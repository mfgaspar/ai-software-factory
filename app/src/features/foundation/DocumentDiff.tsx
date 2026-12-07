import { useMemo, useState, type ReactNode } from 'react'
import { ApiError, errorMessage } from '@/api/client'
import { useFoundationDocumentContent } from '@/api/queries'
import { cn } from '@/lib/cn'
import { lineDiff, type DiffLine } from '@/lib/lineDiff'
import { Button, Skeleton } from '@/ui'

const MARKS: Record<DiffLine['op'], { mark: string; word: string; tone: string }> = {
  same: { mark: ' ', word: '', tone: 'text-term-text' },
  add: { mark: '+', word: 'Added: ', tone: 'bg-term-result/15 text-term-result' },
  del: { mark: '-', word: 'Removed: ', tone: 'bg-term-error/15 text-term-error line-through' },
}

/**
 * What a document's working copy changes against its published one, line by line, with a
 * toggle to the plain document (`document`). A document with no published copy (404) is
 * all added.
 */
export function DocumentDiff({ repo, path, document }: { repo: string; path: string; document: ReactNode }) {
  const [showDocument, setShowDocument] = useState(false)
  const published = useFoundationDocumentContent(repo, 'published', path)
  const working = useFoundationDocumentContent(repo, 'working', path)
  const notPublished = published.error instanceof ApiError && published.error.status === 404
  const before = published.data?.text ?? ''
  const after = working.data?.text
  const lines = useMemo(
    () => (after === undefined || (!published.data && !notPublished) ? null : lineDiff(before, after)),
    [before, after, published.data, notPublished],
  )
  const error = working.isError ? working.error : published.isError && !notPublished ? published.error : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-5 pt-4">
        <Button variant="secondary" size="sm" onClick={() => setShowDocument((shown) => !shown)}>
          {showDocument ? 'Show changes' : 'Show document'}
        </Button>
      </div>
      {showDocument ? (
        document
      ) : error ? (
        <p role="alert" className="m-5 rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
          {errorMessage(error)}
        </p>
      ) : !lines ? (
        <div className="flex flex-col gap-2 p-5" role="status" aria-label="Loading changes">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      ) : (
        <div role="group" aria-label="Changes" className="min-h-0 flex-1 overflow-auto bg-canvas py-5 font-mono text-xs">
          {lines.every((line) => line.op === 'same') && <p className="mb-2 px-5 text-term-system">No changes.</p>}
          {lines.map((line, index) => (
            <div key={index} data-op={line.op} className={cn('flex gap-2 px-5 whitespace-pre-wrap break-words', MARKS[line.op].tone)}>
              <span aria-hidden="true" className="select-none">{MARKS[line.op].mark}</span>
              <span className="sr-only">{MARKS[line.op].word}</span>
              <span>{line.text}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
