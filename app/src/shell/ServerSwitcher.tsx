import { ChevronDownIcon, PlusIcon, GearIcon } from '@radix-ui/react-icons'
import { useNavigate } from 'react-router-dom'
import { useServers } from '@/api/ServersProvider'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tip,
} from '@/ui'
import { StatusDot } from './StatusDot'

/** Menu items to switch servers (shared by the desktop switcher and the mobile menu). */
export function ServerMenuItems() {
  const { servers, activeId, setActive, session } = useServers()
  const navigate = useNavigate()
  return (
    <>
      <DropdownMenuLabel>Servers</DropdownMenuLabel>
      <DropdownMenuRadioGroup
        value={activeId ?? ''}
        onValueChange={(id) => {
          if (id === activeId) return
          setActive(id)
          navigate('/')
        }}
      >
        {servers.map((s) => (
          <DropdownMenuRadioItem key={s.id} value={s.id}>
            <StatusDot session={session(s.id)} />
            <span className="min-w-0 truncate">{s.name}</span>
            <span className="ml-auto pl-3 text-caption font-normal text-muted">{new URL(s.url).host}</span>
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => navigate('/connect?add=1')}>
        <PlusIcon /> Add server…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={() => navigate('/connect')}>
        <GearIcon /> Manage servers
      </DropdownMenuItem>
    </>
  )
}

export function ServerSwitcher() {
  const { active, session } = useServers()
  return (
    <DropdownMenu>
      <Tip content={active ? `${active.name} (${new URL(active.url).host})` : undefined} side="bottom">
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Server: ${active?.name ?? 'none'}`}
            className="max-w-40 min-w-12 shrink xl:max-w-56"
          >
            {active && <StatusDot session={session(active.id)} />}
            <span className="min-w-0 truncate">{active?.name ?? 'No server'}</span>
            <ChevronDownIcon className="shrink-0" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="start" className="w-72">
        <ServerMenuItems />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
