import { HamburgerMenuIcon } from '@radix-ui/react-icons'
import { useNavigate } from 'react-router-dom'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/ui'
import { DateRangeSelect } from './DateRangeSelect'
import { useDateRange } from './dateRange'
import { PersonSummary, SignOutItem } from './PersonMenu'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ServerMenuItems } from './ServerSwitcher'

/**
 * Under 768 px: project switcher, date filter and a menu. No Workflows, New project or
 * New Feature / Bug (design/test.md FR-09: no builder, wizard or authoring on mobile).
 */
export function MobileHeader() {
  const navigate = useNavigate()
  const range = useDateRange()
  return (
    <header className="sticky top-0 z-30 flex h-header shrink-0 items-center gap-2 border-b border-line bg-paper px-4">
      <ProjectSwitcher allowNew={false} className="max-w-none flex-1" />
      <DateRangeSelect compact />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label="Menu" variant="ghost">
            <HamburgerMenuIcon />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[min(18rem,calc(100vw-2rem))]">
          <PersonSummary />
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => navigate(`/${range.search}`)}>All projects</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate(`/audit${range.search}`)}>Audit</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate(`/documentation${range.search}`)}>Documentation</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate(`/settings${range.search}`)}>Settings</DropdownMenuItem>
          <DropdownMenuSeparator />
          <ServerMenuItems />
          <DropdownMenuSeparator />
          <SignOutItem />
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
