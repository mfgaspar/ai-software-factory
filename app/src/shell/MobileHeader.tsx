import { HamburgerMenuIcon } from '@radix-ui/react-icons'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/ui'
import { DateRangeSelect } from './DateRangeSelect'
import { useDateRange, usesDateRange } from './dateRange'
import { PersonSummary, SignOutItem } from './PersonMenu'
import { ProjectSwitcher } from './ProjectSwitcher'
import { ServerMenuItems } from './ServerSwitcher'
import { ThemeMenuItems } from './ThemeMenuItems'

/**
 * Under 768 px: project switcher, date filter and a menu. Workflows, project setup, and
 * authoring controls are omitted from the mobile companion.
 */
export function MobileHeader() {
  const navigate = useNavigate()
  const range = useDateRange()
  const { pathname } = useLocation()
  return (
    <header className="sticky top-0 z-30 flex h-header shrink-0 items-center gap-2 border-b border-line bg-paper px-4">
      <ProjectSwitcher allowNew={false} className="max-w-none flex-1" />
      {usesDateRange(pathname) && <DateRangeSelect compact />}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton aria-label="Menu" variant="ghost">
            <HamburgerMenuIcon />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-[min(18rem,calc(100vw-2rem))]">
          <PersonSummary />
          <DropdownMenuSeparator />
          <ThemeMenuItems />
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
