import { LightningBoltIcon, PlusIcon } from '@radix-ui/react-icons'
import * as ToggleGroupPrimitive from '@radix-ui/react-toggle-group'
import { Link, useParams } from 'react-router-dom'
import { useRepoDashboard, useWorkItems } from '@/api/queries'
import type { WorkItemType } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { formatUsd, projectPath } from '@/shell/format'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import {
  Button,
  EmptyState,
  Eyebrow,
  Field,
  Input,
  Skeleton,
  STATUS_META,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from '@/ui'
import { AdvisoryLists } from '@/features/advisory/AdvisoryLists'
import { useShowMe } from '@/features/advisory/toTourStart'
import { useAdvisory } from '@/features/advisory/useAdvisory'
import { ItemActionsProvider } from './ItemActions'
import { KpiStrip } from './KpiStrip'
import { MobileQueue } from './MobileQueue'
import { QueueTable } from './QueueTable'
import { useLatest } from '@/features/work-items/useLatest'
import { DEFAULT_QUEUE_STATUSES, useQueueFilters } from './useQueueFilters'

/** Screen 3: dashboard and work item queue (/p/:repo); cards on mobile. */
export function DashboardScreen() {
  const repo = useParams().repo ?? ''
  const range = useDateRange()
  const mobile = useIsMobile()
  const showMe = useShowMe([repo])
  const filters = useQueueFilters()
  const dashboard = useRepoDashboard(repo, range.window)
  const items = useWorkItems(repo, { type: filters.type, q: filters.q || undefined })
  const advisory = useAdvisory([repo])
  // Keep the previous rows on screen while a new filter loads (no skeleton flash).
  const rows = useLatest(items.data) ?? undefined
  const forYouKeys = new Set(advisory.lists.forYou.map((row) => row.item.key))
  const matchingRows = rows?.filter(
    (item) =>
      filters.statuses.includes(item.status) &&
      (!filters.forYou || forYouKeys.has(item.key)),
  )
  const visibleRows = filters.forYou && advisory.loading ? undefined : matchingRows
  const counts = dashboard.data?.counts
  const allCount = counts ? WORK_ITEM_STATUSES.reduce((sum, status) => sum + counts[status].total, 0) : undefined
  const allStatusesSelected = filters.statuses.length === WORK_ITEM_STATUSES.length
  const defaultStatusesSelected =
    filters.statuses.length === DEFAULT_QUEUE_STATUSES.length &&
    DEFAULT_QUEUE_STATUSES.every((status) => filters.statuses.includes(status))
  const filtered = !defaultStatusesSelected || !!(filters.type || filters.forYou || filters.q)
  const newHref = projectPath(repo, 'new') + range.search
  const clearFilters = filters.clear
  const actionNeededFilter = (enabled: boolean) =>
    filters.setForYou(
      enabled,
      enabled ? advisory.lists.forYou.map((row) => row.item.status) : [],
    )
  const actionNeededLabel = `Action needed (${advisory.loading ? '…' : advisory.lists.forYou.length})`

  const empty =
    visibleRows && visibleRows.length === 0 ? (
      filtered ? (
        <EmptyState
          title="No work items match"
          description="Try another status, type or search, or adjust the Action needed filter."
          action={
            <Button size="sm" variant="secondary" onClick={clearFilters}>
              Clear filters
            </Button>
          }
        />
      ) : (
        <EmptyState
          title="No work items yet"
          description="Create a feature or bug, or import from the backlog, to fill the queue."
          action={
            mobile ? undefined : (
              <Button asChild size="sm" variant="primary">
                <Link to={newHref}>+ New / Import</Link>
              </Button>
            )
          }
        />
      )
    ) : null

  return (
    <ItemActionsProvider repo={repo}>
      <Page fill className="flex flex-col gap-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Breadcrumb repo={repo} />
            <h1 className={mobile ? 'truncate text-heading font-semibold' : 'truncate text-display font-semibold'}>{repo}</h1>
          </div>
          <div className="flex items-end gap-6">
            <div className="flex flex-col items-end leading-tight">
              <span className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">
                Spend · {range.label}
              </span>
              {dashboard.data ? (
                <span className="font-mono text-base font-bold tabular-nums" data-testid="repo-spend">
                  {formatUsd(dashboard.data.spend_usd)}
                </span>
              ) : (
                <Skeleton className="mt-1 h-5 w-16" />
              )}
            </div>
            {!mobile && (
              <div className="flex items-center gap-2">
                <Button asChild variant="secondary">
                  <Link to={projectPath(repo, 'foundation') + range.search}>
                    <LightningBoltIcon aria-hidden />
                    Brainstorm again
                  </Link>
                </Button>
                <Button asChild variant="primary">
                  <Link to={newHref}>
                    <PlusIcon />
                    New / Import
                  </Link>
                </Button>
              </div>
            )}
          </div>
        </header>

        {mobile ? (
          <>
            <AllStatusToggle
              count={allCount}
              active={allStatusesSelected}
              onClick={() => filters.setStatuses(WORK_ITEM_STATUSES)}
            />
            <KpiStrip counts={counts} active={filters.statuses} onSelect={filters.setStatuses} compact />
            <AdvisoryLists repos={[repo]} showRepo={false} />
            <section aria-label="Queue" className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Eyebrow as="h2">{filters.forYou ? 'Action needed' : 'Work items'}</Eyebrow>
                <div className="flex flex-wrap items-center gap-4">
                  <Field label={actionNeededLabel} inline>
                    <Switch checked={filters.forYou} onCheckedChange={actionNeededFilter} />
                  </Field>
                </div>
              </div>
              {empty ?? <MobileQueue repo={repo} items={visibleRows} />}
            </section>
          </>
        ) : (
          <div className="grid gap-5 desk:min-h-0 desk:flex-1 desk:grid-rows-[auto_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] xl:desk:grid-rows-[minmax(0,1fr)]">
            <section aria-label="Queue" className="order-2 flex min-w-0 flex-col rounded-sm border border-line bg-card desk:min-h-0 xl:order-1">
              <div className="flex flex-col desk:min-h-0 desk:flex-1">
                <div className="border-b border-line px-4 pt-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <AllStatusToggle
                      count={allCount}
                      active={allStatusesSelected}
                      onClick={() => filters.setStatuses(WORK_ITEM_STATUSES)}
                    />
                    <ToggleGroupPrimitive.Root
                      type="multiple"
                      aria-label="Filter by status"
                      value={filters.statuses}
                      onValueChange={(values) => filters.setStatuses(values as WorkItemStatus[])}
                      className="flex flex-wrap gap-1"
                    >
                      {WORK_ITEM_STATUSES.map((s) => (
                        <ToggleGroupPrimitive.Item
                          key={s}
                          value={s}
                          className="relative inline-flex min-h-9 items-center gap-2 rounded-sm px-3 font-mono text-xs font-bold text-muted transition-tone hover:text-ink data-[state=on]:text-info-ink pointer-coarse:min-h-11"
                        >
                          {STATUS_META[s].label} <Count n={counts?.[s].total} />
                          {filters.statuses.includes(s) && (
                            <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 bg-info-ink" />
                          )}
                        </ToggleGroupPrimitive.Item>
                      ))}
                    </ToggleGroupPrimitive.Root>
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
                  <Input
                    type="search"
                    aria-label="Search work items"
                    placeholder="Search by key or title"
                    value={filters.search}
                    onChange={(e) => filters.setSearch(e.target.value)}
                    className="max-w-sm min-h-9 py-2"
                  />
                  <div className="flex flex-wrap items-center gap-4">
                    <ToggleGroup
                      aria-label="Type"
                      value={filters.type ?? 'all'}
                      onValueChange={(v) => filters.setType(v === 'all' ? undefined : (v as WorkItemType))}
                    >
                      <ToggleGroupItem value="all">All</ToggleGroupItem>
                      <ToggleGroupItem value="feature">Features</ToggleGroupItem>
                      <ToggleGroupItem value="bug">Bugs</ToggleGroupItem>
                    </ToggleGroup>
                    <Field label={actionNeededLabel} inline>
                      <Switch checked={filters.forYou} onCheckedChange={actionNeededFilter} />
                    </Field>
                  </div>
                </div>
                {empty ? (
                  <div className="p-4">{empty}</div>
                ) : (
                  <QueueTable
                    repo={repo}
                    items={visibleRows}
                    loading={(items.isFetching && !items.data) || (filters.forYou && advisory.loading)}
                  />
                )}
              </div>
            </section>
            <div className="order-1 min-w-0 overflow-y-auto pr-3 desk:max-h-[30vh] xl:order-2 xl:desk:max-h-none">
              <AdvisoryLists repos={[repo]} showRepo={false} onShowMe={showMe} />
            </div>
          </div>
        )}
      </Page>
    </ItemActionsProvider>
  )
}

function Count({ n }: { n: number | undefined }) {
  return <span className="rounded-sm bg-neutral-tint px-1.5 py-px tabular-nums text-ink">{n ?? '–'}</span>
}

function AllStatusToggle({ count, active, onClick }: { count: number | undefined; active: boolean; onClick(): void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className="relative inline-flex min-h-9 items-center gap-2 rounded-sm px-3 font-mono text-xs font-bold text-muted transition-tone hover:text-ink data-[state=on]:text-info-ink pointer-coarse:min-h-11"
      data-state={active ? 'on' : 'off'}
    >
      All <Count n={count} />
      {active && <span aria-hidden className="absolute inset-x-2 bottom-0 h-0.5 bg-info-ink" />}
    </button>
  )
}

export default DashboardScreen
