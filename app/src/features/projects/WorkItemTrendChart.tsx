import type { DateWindow, WorkItem } from '@/api/types'
import { buildWorkItemTrend } from './workItemTrend'

const INTENSITY = [
  ['bg-paper-2', 'text-muted'],
  ['bg-activity-green-soft', 'text-positive-ink'],
  ['bg-activity-green', 'text-ink'],
  ['bg-activity-yellow', 'text-ink'],
  ['bg-activity-red', 'text-inverse'],
]

function activityLevel(count: number, maximum: number) {
  if (count === 0) return 0
  return Math.min(4, Math.ceil((count / maximum) * 4))
}

export function WorkItemTrendChart({
  items,
  window,
  loading,
  error,
}: {
  items: WorkItem[]
  window: DateWindow
  loading: boolean
  error: boolean
}) {
  const trend = buildWorkItemTrend(items, window)
  const maximum = Math.max(1, ...trend.buckets.map((bucket) => bucket.features + bucket.bugs))
  const intervalLabel = { day: 'Daily', week: 'Weekly', period: 'Grouped' }[trend.interval]

  return (
    <div className="min-w-0 xl:px-4 xl:first:pl-0 xl:last:pr-0">
      <dt className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">Activity</dt>
      <dd>
        <p className="mt-1 truncate font-mono text-caption text-muted">
          Features / bugs · {intervalLabel.toLowerCase()}
        </p>
        {loading ? (
          <p role="status" className="py-3 text-center font-mono text-caption text-muted">
            Loading…
          </p>
        ) : error ? (
          <p role="alert" className="py-3 font-mono text-caption text-critical-ink">
            Could not load activity.
          </p>
        ) : trend.buckets.length === 0 ? (
          <p className="py-3 font-mono text-caption text-muted">No activity for this range.</p>
        ) : (
          <>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="font-mono text-caption text-muted">Less</span>
              <div aria-hidden className="flex items-center gap-1">
                {INTENSITY.map(([tone], index) => (
                  <span key={index} className={`size-2 rounded-[2px] ${tone}`} />
                ))}
              </div>
              <span className="font-mono text-caption text-muted">More</span>
            </div>
            <div
              role="img"
              aria-label={`Features and bugs activity squares, ${intervalLabel.toLowerCase()} totals`}
              className="mt-2 flex flex-nowrap items-center gap-1"
            >
              {trend.buckets.map((bucket) => {
                const total = bucket.features + bucket.bugs
                const level = activityLevel(total, maximum)
                const [background, foreground] = INTENSITY[level]
                return (
                  <span
                    key={bucket.date}
                    title={`${bucket.label}: ${bucket.features} feature${bucket.features === 1 ? '' : 's'}, ${bucket.bugs} bug${bucket.bugs === 1 ? '' : 's'}`}
                    data-activity-level={level}
                    data-activity-tone={
                      level === 4
                        ? 'red'
                        : level === 3
                          ? 'yellow'
                          : level === 2
                            ? 'green-strong'
                            : level === 1
                              ? 'green'
                              : 'neutral'
                    }
                    data-feature-count={bucket.features}
                    data-bug-count={bucket.bugs}
                    className={`relative grid aspect-square min-w-0 flex-1 basis-0 place-items-center rounded-[3px] font-mono text-[10px] font-semibold tabular-nums ${background} ${foreground}`}
                  >
                    {total}
                  </span>
                )
              })}
            </div>
            <div className="sr-only">
              <table>
                <caption>Features and bugs created over time</caption>
                <thead>
                  <tr>
                    <th scope="col">Date range</th>
                    <th scope="col">Features</th>
                    <th scope="col">Bugs</th>
                  </tr>
                </thead>
                <tbody>
                  {trend.buckets.map((bucket) => (
                    <tr key={bucket.date}>
                      <th scope="row">{bucket.label}</th>
                      <td>{bucket.features}</td>
                      <td>{bucket.bugs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </dd>
    </div>
  )
}
