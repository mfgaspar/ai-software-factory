import type { DateWindow, WorkItem } from '@/api/types'

export interface WorkItemTrendBucket {
  date: string
  label: string
  features: number
  bugs: number
}

export interface WorkItemTrend {
  interval: 'day' | 'week' | 'period'
  buckets: WorkItemTrendBucket[]
}

const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

const shortDate = (date: Date) => date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export function buildWorkItemTrend(items: WorkItem[], window: DateWindow, now = new Date()): WorkItemTrend {
  const oldestItemTime = window.all_time
    ? items.reduce((oldest, item) => {
        const created = Date.parse(item.created_at)
        return Number.isFinite(created) ? Math.min(oldest, created) : oldest
      }, Number.POSITIVE_INFINITY)
    : Number.NaN
  const startTime = window.all_time
    ? oldestItemTime
    : window.since
      ? Date.parse(window.since)
      : Number.NaN
  const endTime = window.all_time
    ? now.getTime()
    : window.until
      ? Date.parse(window.until)
      : now.getTime()
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || endTime <= startTime) {
    return { interval: 'day', buckets: [] }
  }

  const firstDay = new Date(startTime)
  firstDay.setHours(0, 0, 0, 0)
  const daily: WorkItemTrendBucket[] = []
  for (const cursor = new Date(firstDay); cursor.getTime() < endTime; cursor.setDate(cursor.getDate() + 1)) {
    daily.push({
      date: dateKey(cursor),
      label: shortDate(cursor),
      features: 0,
      bugs: 0,
    })
  }

  const byDate = new Map(daily.map((bucket) => [bucket.date, bucket]))
  for (const item of items) {
    const created = Date.parse(item.created_at)
    if (!Number.isFinite(created) || created < startTime || created >= endTime) continue
    const bucket = byDate.get(dateKey(new Date(created)))
    if (bucket) bucket[item.type === 'feature' ? 'features' : 'bugs']++
  }

  if (daily.length <= 14) return { interval: 'day', buckets: daily }

  const interval = daily.length <= 84 ? 'week' : 'period'
  const bucketSize = interval === 'week' ? 7 : Math.ceil(daily.length / 7)
  const aggregated: WorkItemTrendBucket[] = []
  for (let index = 0; index < daily.length; index += bucketSize) {
    const group = daily.slice(index, index + bucketSize)
    const first = group[0]
    const last = group[group.length - 1]
    aggregated.push({
      date: first.date,
      label: `${first.label} – ${last.label}`,
      features: group.reduce((sum, bucket) => sum + bucket.features, 0),
      bugs: group.reduce((sum, bucket) => sum + bucket.bugs, 0),
    })
  }
  return { interval, buckets: aggregated }
}
