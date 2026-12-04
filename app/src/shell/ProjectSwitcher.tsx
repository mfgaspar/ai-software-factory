import { ChevronDownIcon, DashboardIcon, PlusIcon } from '@radix-ui/react-icons'
import { useLocation, useNavigate } from 'react-router-dom'
import { useRepos } from '@/api/queries'
import { useAdvisory } from '@/features/advisory/useAdvisory'
import { cn } from '@/lib/cn'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Spinner,
  Tip,
} from '@/ui'
import { useRepoInUrl } from './currentRepo'
import { useDateRange } from './dateRange'
import { projectPath } from './format'

/** Sections that exist for every project, kept when switching projects. */
const KEEP = new Set(['workflows', 'settings'])

export function ProjectSwitcher({ allowNew = true, className }: { allowNew?: boolean; className?: string }) {
  const repos = useRepos()
  const current = useRepoInUrl()
  const range = useDateRange()
  const names = repos.data?.map((r) => r.name) ?? []
  const advisory = useAdvisory(names)
  const navigate = useNavigate()
  const location = useLocation()

  const go = (repo: string) => {
    const section = location.pathname.split('/')[3]
    navigate(projectPath(repo, section && KEEP.has(section) ? section : '') + range.search)
  }

  return (
    <DropdownMenu>
      <Tip content={current ?? undefined} side="bottom">
        <DropdownMenuTrigger asChild>
          <Button
            variant="tertiary"
            size="sm"
            aria-label={`Project: ${current ?? 'all projects'}`}
            className={cn('min-w-16 max-w-44 shrink justify-between xl:max-w-64', className)}
          >
            <span className="min-w-0 truncate">{current ?? 'All projects'}</span>
            <ChevronDownIcon className="shrink-0" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuItem onSelect={() => navigate(`/${range.search}`)}>
          <DashboardIcon /> All projects
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Projects</DropdownMenuLabel>
        {repos.isPending && (
          <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted">
            <Spinner /> Loading projects…
          </div>
        )}
        {repos.isSuccess && names.length === 0 && <p className="px-3 py-2 text-xs text-muted">No projects yet</p>}
        <DropdownMenuRadioGroup value={current ?? ''} onValueChange={go}>
          {names.map((name) => {
            const forYou = advisory.forYouIn[name]
            return (
              <DropdownMenuRadioItem key={name} value={name}>
                <span className="min-w-0 truncate">{name}</span>
                {forYou !== undefined && (
                  <Badge
                    variant={forYou > 0 ? 'attention' : 'neutral'}
                    className="ml-auto tabular-nums"
                  >
                    {forYou}
                    <span className="sr-only">{forYou === 1 ? ' action needed' : ' actions needed'}</span>
                  </Badge>
                )}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
        {allowNew && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => navigate('/new-project')}>
              <PlusIcon /> New project…
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
