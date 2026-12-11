import type { ActivityEntry } from './activityModel'
import { MarkdownInlineContent } from '@/ui/MarkdownContent'

export function ActivityItem({ entry, surface }: { entry: ActivityEntry; surface: 'conversation' | 'step-log' }) {
  const terminal = surface === 'step-log'
  const stateLabel = {
    running: 'Working',
    done: 'Completed',
    failed: 'Failed',
    stopped: 'Stopped',
  }[entry.state]
  const stateClass = entry.state === 'failed'
    ? terminal ? 'text-term-error' : 'text-critical-ink'
    : terminal ? 'text-term-system' : 'text-muted'
  const resultSummary = entry.result?.summary
  const detail = entry.result?.detail
  const error = entry.result?.error
  const changePreview = entry.change?.preview?.join('\n')
  const expandable = Boolean((detail && detail !== error) || changePreview)

  return (
    <div className={`font-mono text-xs ${terminal ? 'text-term-system' : 'text-muted'}${entry.subagent ? ' ml-4' : ''}`}>
      <p role={entry.state === 'running' ? 'status' : undefined} className={stateClass}>
        {stateLabel}: {entry.label}
        {entry.path ? ` · ${entry.path}` : ''}
        {entry.description && <> · <MarkdownInlineContent text={entry.description} /></>}
        {resultSummary && <> · <MarkdownInlineContent text={resultSummary} /></>}
        {entry.change ? ` · +${entry.change.added} −${entry.change.removed}` : ''}
        {entry.durationMs !== undefined ? ` · ${formatDuration(entry.durationMs)}` : ''}
      </p>
      {error && (
        <p className={`ml-4 ${terminal ? 'text-term-error' : 'text-critical-ink'}`}>
          <MarkdownInlineContent text={error} />
        </p>
      )}
      {expandable && (
        <details className="ml-4">
          <summary className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
            {changePreview && !detail ? 'Changes' : 'Result details'}
          </summary>
          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap border-l border-line pl-3">
            {detail && detail !== error ? detail : changePreview}
          </pre>
        </details>
      )}
    </div>
  )
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
}
