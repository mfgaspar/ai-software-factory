import { ChevronDownIcon, PlusIcon } from '@radix-ui/react-icons'
import type { ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import { useRepos } from '@/api/queries'
import { AdvisoryButton } from '@/features/advisory/AdvisoryButton'
import { cn } from '@/lib/cn'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Separator,
  Tip,
} from '@/ui'
import { useRepoInUrl } from './currentRepo'
import { DateRangeSelect } from './DateRangeSelect'
import { useDateRange } from './dateRange'
import { projectPath } from './format'
import { PersonMenu } from './PersonMenu'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ServerSwitcher } from './ServerSwitcher'
import { NARROW_TOP_BAR_QUERY, useMediaQuery } from './useIsMobile'
import { usesDateRange } from './dateRange'
import { Wordmark } from './Wordmark'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-control px-2 py-1 font-mono text-xs font-semibold whitespace-nowrap text-ink transition-tone hover:bg-paper-2',
    isActive && 'underline decoration-ink decoration-2 underline-offset-[6px]',
  )

function NavItem({ to, children }: { to: string; children: ReactNode }) {
  return (
    <NavLink to={to} className={linkClass}>
      {children}
    </NavLink>
  )
}

const NEW_LABEL = 'New Feature / Bug'

/** "New Feature / Bug"; `short` shows just "New" (the full label stays the accessible name). */
export function NewWorkItemButton({ repo, short = false }: { repo: string | null; short?: boolean }) {
  const { can } = useCan()
  const range = useDateRange()
  const access = repo ? can('work', repo) : { allowed: false, reason: 'Create a project first' }
  const label = (
    <>
      <PlusIcon aria-hidden /> {short ? 'New' : NEW_LABEL}
    </>
  )
  if (!repo || !access.allowed) {
    return (
      <Tip content={access.reason ?? undefined}>
        <Button variant="primary" size="sm" disabled aria-label={short ? NEW_LABEL : undefined} className="shrink-0">
          {label}
        </Button>
      </Tip>
    )
  }
  const button = (
    <Button variant="primary" size="sm" asChild className="shrink-0">
      <NavLink to={projectPath(repo, 'new') + range.search} end aria-label={short ? NEW_LABEL : undefined}>
        {label}
      </NavLink>
    </Button>
  )
  return short ? <Tip content={NEW_LABEL}>{button}</Tip> : button
}

const MANAGE_SECTIONS = ['/workflows', '/settings']

/** Configuration destinations; Documentation and Audit fold in on narrow desktop. */
function ManageMenu({
  repo,
  search,
  compact = false,
}: {
  repo: string | null
  search: string
  compact?: boolean
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const inManage = MANAGE_SECTIONS.some((s) => pathname.endsWith(s))
  const repos = useRepos()
  const names = (repos.data ?? []).map((r) => r.name)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'shrink-0 font-mono text-xs',
            inManage && 'underline decoration-ink decoration-2 underline-offset-[6px]',
          )}
        >
          {compact ? 'More' : 'Manage'} <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {compact && (
          <>
            <DropdownMenuItem onSelect={() => navigate(`/documentation${search}`)}>Documentation</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate(`/audit${search}`)}>Audit</DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuLabel>Configuration</DropdownMenuLabel>
        {/* The server's workflows, shared by every project. */}
        <DropdownMenuItem onSelect={() => navigate(`/workflows${search}`)}>Workflows</DropdownMenuItem>
        {repo ? (
          <DropdownMenuItem onSelect={() => navigate(projectPath(repo, 'settings') + search)}>
            Project settings
          </DropdownMenuItem>
        ) : (
          // No project open (the Projects list): pick which project's settings.
          <DropdownMenuSub>
            <DropdownMenuSubTrigger disabled={names.length === 0}>Project settings</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuLabel>Project</DropdownMenuLabel>
              {names.map((name) => (
                <DropdownMenuItem key={name} onSelect={() => navigate(projectPath(name, 'settings') + search)}>
                  {name}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        <DropdownMenuItem onSelect={() => navigate(`/settings${search}`)}>Server settings</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The desktop top bar: a 55 px paper band with a hairline bottom edge (DESIGN.md header).
 * The wordmark goes to the project list. Under 1200 px, Documentation folds into More and
 * the primary action reads "New".
 */
export function TopBar() {
  const repo = useRepoInUrl()
  const range = useDateRange()
  const narrow = useMediaQuery(NARROW_TOP_BAR_QUERY)
  const { pathname } = useLocation()
  const showRange = usesDateRange(pathname)
  return (
    <header className="sticky top-0 z-30 flex h-header min-w-0 shrink-0 items-center gap-2 border-b border-line bg-paper px-4 lg:gap-3 lg:px-6">
      <Wordmark to={`/${range.search}`} condensed />
      <Separator orientation="vertical" className="h-6" />
      <ServerSwitcher />
      <ProjectSwitcher />
      <div className="min-w-0 flex-1" />
      {showRange && <DateRangeSelect />}
      {narrow ? (
        <>
          <AdvisoryButton />
          <ManageMenu repo={repo} search={range.search} compact />
        </>
      ) : (
        <nav aria-label="Main" className="flex shrink-0 items-center gap-1">
          <AdvisoryButton />
          <NavItem to={`/documentation${range.search}`}>Documentation</NavItem>
          <NavItem to={`/audit${range.search}`}>Audit</NavItem>
          <ManageMenu repo={repo} search={range.search} />
        </nav>
      )}
      {repo && <NewWorkItemButton repo={repo} short={narrow} />}
      <PersonMenu />
    </header>
  )
}
