import { LightningBoltIcon, PlusIcon } from '@radix-ui/react-icons'
import { cn } from '@/lib/cn'
import { Link, useParams } from 'react-router-dom'
import { useRepoDashboard, useWorkItems } from '@/api/queries'
import type { Dashboard, WorkItemType } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { formatUsd, projectPath } from '@/shell/format'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import {
  Button,
  EmptyState,
  Eyebrow,
  Input,
  Skeleton,
  STATUS_META,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToggleGroup,
  ToggleGroupItem,
  WORK_ITEM_STATUSES,
  type WorkItemStatus,
} from '@/ui'
import { AttentionPanel } from './AttentionPanel'
import { ItemActionsProvider } from './ItemActions'
import { KpiStrip } from './KpiStrip'
import { MobileQueue } from './MobileQueue'
import { QueueTable } from './QueueTable'
import { useLatest } from '@/features/work-items/useLatest'
import { useQueueFilters } from './useQueueFilters'

const total = (counts: Dashboard['counts'] | undefined) =>
  counts ? WORK_ITEM_STATUSES.reduce((n, s) => n + counts[s].total, 0) : undefined

/** Screen 3: dashboard and work item queue (/p/:repo); cards on mobile. */
export function DashboardScreen() {
  const repo = useParams().repo ?? ''
  const range = useDateRange()
  const mobile = useIsMobile()
  const filters = useQueueFilters()
  const dashboard = useRepoDashboard(repo, range.window)
  const items = useWorkItems(repo, { status: filters.status, type: filters.type, q: filters.q || undefined })
  // Keep the previous rows on screen while a new filter loads (no skeleton flash).
  const rows = useLatest(items.data) ?? undefined
  const counts = dashboard.data?.counts
  const filtered = !!(filters.status || filters.type || filters.q)
  const newHref = projectPath(repo, 'new') + range.search
  const attention = !!dashboard.data?.attention.length

  const empty =
    rows && rows.length === 0 ? (
      filtered ? (
        <EmptyState
          title="No work items match"
          description="Try another status, type or search."
          action={
            <Button size="sm" variant="secondary" onClick={filters.clear}>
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

        <KpiStrip counts={counts} active={filters.status} onSelect={filters.setStatus} compact={mobile} />

        {mobile ? (
          <section aria-label="Queue" className="flex flex-col gap-3">
            <Eyebrow as="h2">{filters.status ? STATUS_META[filters.status].label : 'All work items'}</Eyebrow>
            {empty ?? <MobileQueue repo={repo} items={rows} />}
          </section>
        ) : (
          <div
            className={cn(
              'grid gap-5 desk:min-h-0 desk:flex-1',
              attention
                ? 'desk:grid-rows-[auto_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(300px,380px)] xl:desk:grid-rows-[minmax(0,1fr)]'
                : 'desk:grid-rows-[minmax(0,1fr)]',
            )}
          >
            <section aria-label="Queue" className="order-2 flex min-w-0 flex-col rounded-sm border border-line bg-card desk:min-h-0 xl:order-1">
              <Tabs
                value={filters.status ?? 'all'}
                onValueChange={(v) => filters.setStatus(v === 'all' ? undefined : (v as WorkItemStatus))}
                className="flex flex-col desk:min-h-0 desk:flex-1"
              >
                <TabsList aria-label="Filter by status" className="px-4 pt-2">
                  <TabsTrigger value="all">
                    All <Count n={total(counts)} />
                  </TabsTrigger>
                  {WORK_ITEM_STATUSES.map((s) => (
                    <TabsTrigger key={s} value={s}>
                      {STATUS_META[s].label} <Count n={counts?.[s].total} />
                    </TabsTrigger>
                  ))}
                </TabsList>
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
                  <Input
                    type="search"
                    aria-label="Search work items"
                    placeholder="Search by key or title"
                    value={filters.search}
                    onChange={(e) => filters.setSearch(e.target.value)}
                    className="max-w-sm min-h-9 py-2"
                  />
                  <ToggleGroup
                    aria-label="Type"
                    value={filters.type ?? 'all'}
                    onValueChange={(v) => filters.setType(v === 'all' ? undefined : (v as WorkItemType))}
                  >
                    <ToggleGroupItem value="all">All</ToggleGroupItem>
                    <ToggleGroupItem value="feature">Features</ToggleGroupItem>
                    <ToggleGroupItem value="bug">Bugs</ToggleGroupItem>
                  </ToggleGroup>
                </div>
                {['all', ...WORK_ITEM_STATUSES].map((v) => (
                  <TabsContent key={v} value={v} className="pt-0 desk:min-h-0 desk:flex-1 data-[state=inactive]:hidden">
                    {empty ? (
                      <div className="p-4">{empty}</div>
                    ) : (
                      <QueueTable repo={repo} items={rows} loading={items.isFetching && !items.data} />
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            </section>
            {attention && (
              <AttentionPanel
                repo={repo}
                items={dashboard.data?.attention}
                className="order-1 min-w-0 desk:max-h-[30vh] xl:order-2 xl:desk:max-h-none"
              />
            )}
          </div>
        )}
      </Page>
    </ItemActionsProvider>
  )
}

function Count({ n }: { n: number | undefined }) {
  return <span className="rounded-sm bg-neutral-tint px-1.5 py-px tabular-nums text-ink">{n ?? '–'}</span>
}

export default DashboardScreen
