import { PlusIcon } from '@radix-ui/react-icons'
import type { ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import { cn } from '@/lib/cn'
import { Button, DropdownMenuItem, DropdownMenuSeparator, Separator, Tip } from '@/ui'
import { useCurrentRepo } from './currentRepo'
import { DateRangeSelect } from './DateRangeSelect'
import { useDateRange } from './dateRange'
import { projectPath } from './format'
import { PersonMenu } from './PersonMenu'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ServerSwitcher } from './ServerSwitcher'
import { Spend } from './Spend'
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

export function NewWorkItemButton({ repo }: { repo: string | null }) {
  const { can } = useCan()
  const range = useDateRange()
  const access = repo ? can('work', repo) : { allowed: false, reason: 'Create a project first' }
  if (!repo || !access.allowed) {
    return (
      <Tip content={access.reason ?? undefined}>
        <Button variant="primary" size="sm" disabled>
          <PlusIcon /> New Feature / Bug
        </Button>
      </Tip>
    )
  }
  return (
    <Button variant="primary" size="sm" asChild>
      <NavLink to={projectPath(repo, 'new') + range.search} end>
        <PlusIcon /> New Feature / Bug
      </NavLink>
    </Button>
  )
}

/** The desktop top bar: a 55 px paper band with a hairline bottom edge (DESIGN.md header). */
export function TopBar() {
  const repo = useCurrentRepo()
  const range = useDateRange()
  const navigate = useNavigate()
  const home = repo ? projectPath(repo) + range.search : '/'
  return (
    <header className="sticky top-0 z-30 flex h-header items-center gap-3 border-b border-line bg-paper px-4 lg:px-6">
      <Wordmark to={home} />
      <Separator orientation="vertical" className="h-6" />
      <ServerSwitcher />
      <ProjectSwitcher />
      <div className="min-w-0 flex-1" />
      <DateRangeSelect />
      <Spend className="hidden xl:flex" />
      <nav aria-label="Main" className="hidden items-center gap-1 lg:flex">
        {repo && <NavItem to={projectPath(repo, 'workflows') + range.search}>Workflows</NavItem>}
        <NavItem to={`/audit${range.search}`}>Audit</NavItem>
        <NavItem to={`/settings${range.search}`}>Settings</NavItem>
      </nav>
      <NewWorkItemButton repo={repo} />
      <PersonMenu
        extra={
          <div className="lg:hidden">
            <DropdownMenuSeparator />
            {repo && (
              <DropdownMenuItem onSelect={() => navigate(projectPath(repo, 'workflows') + range.search)}>
                Workflows
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => navigate(`/audit${range.search}`)}>Audit</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => navigate(`/settings${range.search}`)}>Settings</DropdownMenuItem>
          </div>
        }
      />
    </header>
  )
}
