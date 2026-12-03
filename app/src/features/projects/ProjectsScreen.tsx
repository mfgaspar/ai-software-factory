import { ArrowRightIcon, PlusIcon } from '@radix-ui/react-icons'
import { Link } from 'react-router-dom'
import { errorMessage } from '@/api/client'
import { useServers } from '@/api/ServersProvider'
import { useRepoDashboards, useRepos } from '@/api/queries'
import type { Dashboard, Repo } from '@/api/types'
import { cn } from '@/lib/cn'
import { useDateRange } from '@/shell/dateRange'
import { formatUsd, projectPath } from '@/shell/format'
import { Page, Pane, ScreenSkeleton } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import { Badge, Button, EmptyState, Eyebrow, Panel, Skeleton, STATUS_META, WORK_ITEM_STATUSES } from '@/ui'

const total = (counts: Dashboard['counts']) => WORK_ITEM_STATUSES.reduce((n, s) => n + counts[s].total, 0)

function ProjectCard({ repo, dashboard, search }: { repo: Repo; dashboard: Dashboard | undefined; search: string }) {
  const href = projectPath(repo.name) + search
  const attention = dashboard?.counts.needs_attention.total ?? 0
  return (
    <li className="flex min-w-0">
      <article
        aria-label={repo.name}
        className={cn(
          'flex w-full min-w-0 flex-col gap-4 rounded-sm border bg-card p-4 transition-tone hover:border-line-strong',
          attention > 0 ? 'border-attention-ink' : 'border-line',
        )}
      >
        <header className="flex min-w-0 items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">
              <Link to={href} className="hover:underline">
                {repo.name}
              </Link>
            </h2>
            <p className="truncate font-mono text-xs text-muted" title={repo.path}>
              {repo.origin_url ?? repo.path}
            </p>
          </div>
          {dashboard ? (
            attention > 0 ? (
              <Badge variant="attention" className="shrink-0 tabular-nums">
                {attention} need{attention === 1 ? 's' : ''} attention
              </Badge>
            ) : (
              <Badge variant="neutral" className="shrink-0">
                {total(dashboard.counts)} item{total(dashboard.counts) === 1 ? '' : 's'}
              </Badge>
            )
          ) : (
            <Skeleton className="h-5 w-20" />
          )}
        </header>

        <dl className="grid grid-cols-3 gap-x-3 gap-y-2 font-mono text-xs">
          {WORK_ITEM_STATUSES.map((s) => (
            <div key={s} className="flex min-w-0 flex-col">
              <dt className="flex min-h-7 items-start gap-1.5 text-caption leading-tight tracking-wider text-muted uppercase">
                {STATUS_META[s].chip && <span aria-hidden className={cn('mt-0.5 size-2 shrink-0 rounded-[2px]', STATUS_META[s].chip)} />}
                {STATUS_META[s].label}
              </dt>
              <dd className="text-base font-semibold tabular-nums">
                {dashboard ? dashboard.counts[s].total : <Skeleton className="mt-1 h-4 w-6" />}
              </dd>
            </div>
          ))}
        </dl>

        {dashboard && dashboard.attention.length > 0 && (
          <ul aria-label="Needs attention" className="flex flex-col gap-1 border-t border-line pt-3">
            {dashboard.attention.slice(0, 3).map((item) => (
              <li key={item.key} className="flex min-w-0 items-baseline gap-2 text-sm">
                <Link
                  to={projectPath(repo.name, `items/${encodeURIComponent(item.key)}`) + search}
                  className="shrink-0 font-mono text-xs font-semibold hover:underline"
                >
                  {item.key}
                </Link>
                <span className="truncate text-muted">{item.title}</span>
              </li>
            ))}
            {dashboard.attention.length > 3 && (
              <li className="font-mono text-xs text-muted">+{dashboard.attention.length - 3} more</li>
            )}
          </ul>
        )}

        <footer className="mt-auto flex items-center justify-between gap-3 border-t border-line pt-3">
          <span className="font-mono text-xs text-muted">
            Spend <span className="font-semibold text-ink tabular-nums">{dashboard ? formatUsd(dashboard.spend_usd) : '–'}</span>
          </span>
          <Button asChild size="sm" variant="secondary">
            <Link to={href} aria-label={`Open ${repo.name}`}>
              Open <ArrowRightIcon aria-hidden />
            </Link>
          </Button>
        </footer>
      </article>
    </li>
  )
}

/** `/`: the active server's projects, each with what needs attention, and a way into it. */
export function ProjectsScreen() {
  const repos = useRepos()
  const { active } = useServers()
  const range = useDateRange()
  const mobile = useIsMobile()
  const names = repos.data?.map((r) => r.name) ?? []
  const dashboards = useRepoDashboards(names, range.window)

  if (repos.isPending) return <ScreenSkeleton />
  if (repos.isError) {
    return (
      <Page className="max-w-[640px]">
        <Panel title="Can't load the projects">
          <p className="font-mono text-sm text-critical-ink">{errorMessage(repos.error)}</p>
          <Button className="mt-4" variant="secondary" onClick={() => void repos.refetch()}>
            Try again
          </Button>
        </Panel>
      </Page>
    )
  }

  const newButton = !mobile && (
    <Button asChild variant="primary">
      <Link to="/new-project">
        <PlusIcon aria-hidden /> New project
      </Link>
    </Button>
  )

  return (
    <Page fill className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <Eyebrow>{active?.name ?? 'Server'}</Eyebrow>
          <h1 className={mobile ? 'text-heading font-semibold' : 'text-display font-semibold'}>Projects</h1>
        </div>
        {names.length > 0 && newButton}
      </header>
      <Pane>
        {names.length === 0 ? (
          <EmptyState
            title="No projects on this server yet"
            description="A project is a git repo on the compose server. Register one to start building."
            action={newButton || undefined}
          />
        ) : (
          <ul aria-label="Projects" className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,340px),1fr))]">
            {repos.data.map((repo, i) => (
              <ProjectCard key={repo.id} repo={repo} dashboard={dashboards[i]?.data} search={range.search} />
            ))}
          </ul>
        )}
      </Pane>
    </Page>
  )
}

export default ProjectsScreen
