import { ChevronDownIcon, PlusIcon } from '@radix-ui/react-icons'
import type { ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import { cn } from '@/lib/cn'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Separator,
  Tip,
} from '@/ui'
import { useCurrentRepo } from './currentRepo'
import { DateRangeSelect } from './DateRangeSelect'
import { useDateRange } from './dateRange'
import { projectPath } from './format'
import { PersonMenu } from './PersonMenu'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ServerSwitcher } from './ServerSwitcher'
import { Spend } from './Spend'
import { NARROW_TOP_BAR_QUERY, useMediaQuery } from './useIsMobile'
import { Wordmark } from './Wordmark'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'rounded-control px-2 py-1 font-mono text-xs font-semibold whitespace-nowrap text-ink transition-tone hover:bg-paper-2',
    isActive && 'underline decoration-critical decoration-2 underline-offset-[6px]',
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

/** Workflows / Audit / Settings folded into one menu when the bar is narrow. */
function MoreMenu({ repo, search }: { repo: string | null; search: string }) {
  const navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="shrink-0 font-mono text-xs">
          More <ChevronDownIcon aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {repo && (
          <DropdownMenuItem onSelect={() => navigate(projectPath(repo, 'workflows') + search)}>Workflows</DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => navigate(`/audit${search}`)}>Audit</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => navigate(`/settings${search}`)}>Settings</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The desktop top bar: a 55 px paper band with a hairline bottom edge (DESIGN.md header).
 * Fits 768–1440 px: Total spend shows from 1280 px; under 1200 px the section links fold into
 * "More" and the primary action reads "New".
 */
export function TopBar() {
  const repo = useCurrentRepo()
  const range = useDateRange()
  const narrow = useMediaQuery(NARROW_TOP_BAR_QUERY)
  const home = repo ? projectPath(repo) + range.search : '/'
  return (
    <header className="sticky top-0 z-30 flex h-header min-w-0 items-center gap-2 border-b border-line bg-paper px-4 lg:gap-3 lg:px-6">
      <Wordmark to={home} condensed />
      <Separator orientation="vertical" className="h-6" />
      <ServerSwitcher />
      <ProjectSwitcher />
      <div className="min-w-0 flex-1" />
      <DateRangeSelect />
      <Spend className="hidden xl:flex" />
      {narrow ? (
        <MoreMenu repo={repo} search={range.search} />
      ) : (
        <nav aria-label="Main" className="flex shrink-0 items-center gap-1">
          {repo && <NavItem to={projectPath(repo, 'workflows') + range.search}>Workflows</NavItem>}
          <NavItem to={`/audit${range.search}`}>Audit</NavItem>
          <NavItem to={`/settings${range.search}`}>Settings</NavItem>
        </nav>
      )}
      <NewWorkItemButton repo={repo} short={narrow} />
      <PersonMenu />
    </header>
  )
}
