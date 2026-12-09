import { ExitIcon } from '@radix-ui/react-icons'
import type { ReactNode } from 'react'
import { ROLE_LABEL } from '@/api/access'
import { useMe } from '@/api/queries'
import { useServers } from '@/api/ServersProvider'
import {
  Avatar,
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/ui'
import { ThemeMenuItems } from './ThemeMenuItems'

/** Who is signed in: name, email, Admin badge and the role in each project. */
export function PersonSummary() {
  const me = useMe().data
  if (!me) return <p className="px-3 py-2 text-xs text-muted">Loading…</p>
  const roles = Object.entries(me.repos)
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <div className="flex items-center gap-2">
        <Avatar name={me.name} />
        <div className="min-w-0">
          <p className="truncate font-mono text-sm font-bold">{me.name}</p>
          {me.email && <p className="truncate text-xs text-muted">{me.email}</p>}
        </div>
        {me.admin && (
          <Badge variant="info" className="ml-auto">
            Admin
          </Badge>
        )}
      </div>
      {roles.length > 0 ? (
        <ul className="flex flex-col gap-1" aria-label="Roles">
          {roles.map(([repo, role]) => (
            <li key={repo} className="flex items-center justify-between gap-3 font-mono text-xs">
              <span className="min-w-0 truncate">{repo}</span>
              <span className="text-muted">{ROLE_LABEL[role]}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted">{me.admin ? 'Admin: every project, every action.' : 'No project roles yet.'}</p>
      )}
    </div>
  )
}

/** The Sign out item for the active server (disabled when it has no sign-in). */
export function SignOutItem() {
  const { active, session, signOut } = useServers()
  if (!active) return null
  const state = session(active.id)
  return (
    <DropdownMenuItem disabled={state !== 'signed_in' && state !== 'reconnecting'} onSelect={() => void signOut(active.id)}>
      <ExitIcon /> {state === 'not_needed' ? 'Sign-in is off on this server' : 'Sign out'}
    </DropdownMenuItem>
  )
}

export function PersonMenu({ extra }: { extra?: ReactNode }) {
  const me = useMe().data
  const name = me?.name ?? '…'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label={`Account: ${name}`} className="inline-flex shrink-0 items-center rounded-full">
          <Avatar name={name} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuLabel>Signed in as</DropdownMenuLabel>
        <PersonSummary />
        {extra}
        <DropdownMenuSeparator />
        <ThemeMenuItems />
        <DropdownMenuSeparator />
        <SignOutItem />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
