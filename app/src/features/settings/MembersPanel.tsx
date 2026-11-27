import { LockClosedIcon } from '@radix-ui/react-icons'
import { useState, type FormEvent } from 'react'
import { ROLE_LABEL, useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import { useMembers, useRemoveMember, useSetMember, useUsers } from '@/api/queries'
import type { Member, Role, SetMemberBody } from '@/api/types'
import { absoluteTime, relativeTime } from '@/features/audit/meta'
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Field,
  Input,
  Panel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Table,
  TBody,
  Td,
  Th,
  THead,
  Tip,
  Tr,
  toast,
} from '@/ui'

const ROLES: Role[] = ['member', 'tech_lead', 'superuser']
export const SUPERUSER_REASON = 'Naming or changing a Superuser needs the Admin role'
const NONE = '__none'

const who = (m: Member) => m.user_id ?? m.email ?? ''
const displayName = (m: Member) => m.name ?? m.email ?? m.user_id ?? 'Unknown'
const bodyFor = (m: Member, role: Role): SetMemberBody =>
  m.user_id ? { user_id: m.user_id, role } : { email: m.email ?? '', role }

export function Notice({ children }: { children: string }) {
  return (
    <p role="note" className="flex items-center gap-2 rounded-sm bg-neutral-tint px-3 py-2 font-mono text-xs text-ink">
      <LockClosedIcon aria-hidden className="size-3.5 shrink-0 text-muted" />
      {children}
    </p>
  )
}

function RoleSelect({
  value,
  onChange,
  disabled,
  admin,
  label,
  compact = true,
}: {
  compact?: boolean
  value: Role
  onChange: (r: Role) => void
  disabled: boolean
  admin: boolean
  label: string
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Role)} disabled={disabled}>
      <SelectTrigger aria-label={label} className={compact ? 'min-h-9 w-40 py-1.5' : 'w-40'}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {ROLES.map((r) => (
          <SelectItem key={r} value={r} disabled={r === 'superuser' && !admin && value !== 'superuser'}>
            {ROLE_LABEL[r]}
            {r === 'superuser' && !admin && value !== 'superuser' ? ' — needs Admin' : ''}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function MembersPanel({ repo }: { repo: string }) {
  const { can, me } = useCan()
  const manage = can('manage_members', repo)
  const admin = !!me?.admin
  const members = useMembers(repo)
  const setMember = useSetMember(repo)
  const [removing, setRemoving] = useState<Member | null>(null)

  const change = (m: Member, role: Role) => {
    if (role === m.role) return
    setMember.mutate(bodyFor(m, role), {
      onSuccess: () => toast({ variant: 'success', title: `${displayName(m)} is now ${ROLE_LABEL[role]}` }),
    })
  }

  return (
    <div className="flex flex-col gap-4">
      {!manage.allowed && manage.reason && <Notice>{manage.reason}</Notice>}
      <Panel title={`Members${members.data ? ` (${members.data.length})` : ''}`} flush>
        {members.isPending ? (
          <Skeleton className="m-4 h-24" />
        ) : members.isError ? (
          <p role="alert" className="p-4 font-mono text-sm text-critical-ink">
            {errorMessage(members.error)}
          </p>
        ) : !members.data.length ? (
          <p className="p-4 text-sm text-muted">No members yet. Admins can do everything in every project.</p>
        ) : (
          <Table aria-label="Members">
            <THead>
              <tr>
                <Th>Person</Th>
                <Th>Role</Th>
                <Th>Last seen</Th>
                <Th>
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </THead>
            <TBody>
              {members.data.map((m) => {
                const lockedSuper = m.role === 'superuser' && !admin
                const roleReason = !manage.allowed ? manage.reason : lockedSuper ? SUPERUSER_REASON : null
                return (
                  <Tr key={who(m)}>
                    <Td>
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={displayName(m)} size="sm" />
                        <span className="flex min-w-0 flex-col">
                          <span className="flex items-center gap-2">
                            <span className="truncate text-sm text-ink">{displayName(m)}</span>
                            {m.pending && (
                              <Tip content="Added by email; gets the role when they first sign in">
                                <Badge variant="attention" tabIndex={0}>
                                  pending
                                </Badge>
                              </Tip>
                            )}
                          </span>
                          {m.name && m.email && <span className="truncate font-mono text-caption text-muted">{m.email}</span>}
                        </span>
                      </span>
                    </Td>
                    <Td>
                      <Tip content={roleReason ?? undefined}>
                        <span tabIndex={roleReason ? 0 : undefined} className="inline-flex rounded-control">
                          <RoleSelect
                            value={m.role}
                            onChange={(r) => change(m, r)}
                            disabled={!!roleReason || setMember.isPending}
                            admin={admin}
                            label={`Role of ${displayName(m)}`}
                          />
                        </span>
                      </Tip>
                    </Td>
                    <Td className="font-mono text-xs whitespace-nowrap text-muted">
                      {m.last_seen ? (
                        <Tip content={absoluteTime(m.last_seen)}>
                          <time tabIndex={0} dateTime={m.last_seen}>
                            {relativeTime(m.last_seen)}
                          </time>
                        </Tip>
                      ) : (
                        'never'
                      )}
                    </Td>
                    <Td className="text-right">
                      <Tip content={manage.allowed ? undefined : (manage.reason ?? undefined)}>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={!manage.allowed}
                          onClick={() => setRemoving(m)}
                          aria-label={`Remove ${displayName(m)}`}
                        >
                          Remove
                        </Button>
                      </Tip>
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        )}
      </Panel>
      <AddMember repo={repo} allowed={manage.allowed} reason={manage.reason} admin={admin} existing={members.data ?? []} />
      <RemoveDialog repo={repo} member={removing} onClose={() => setRemoving(null)} />
    </div>
  )
}

function RemoveDialog({ repo, member, onClose }: { repo: string; member: Member | null; onClose: () => void }) {
  const remove = useRemoveMember(repo)
  const [shown, setShown] = useState<Member | null>(member)
  if (member && member !== shown) setShown(member)
  const m = member ?? shown
  return (
    <Dialog
      open={!!member}
      onOpenChange={(open) => {
        if (!open) {
          remove.reset()
          onClose()
        }
      }}
    >
      <DialogContent
        size="sm"
        title={m ? `Remove ${displayName(m)}?` : 'Remove member?'}
        description={`They lose their ${m ? ROLE_LABEL[m.role] : ''} role on ${repo}. They can still read the project.`}
      >
        {remove.isError && (
          <p role="alert" className="rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
            {errorMessage(remove.error)}
          </p>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="secondary">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() =>
              m &&
              remove.mutate(who(m), {
                onSuccess: () => {
                  toast({ variant: 'success', title: `Removed ${displayName(m)}` })
                  remove.reset()
                  onClose()
                },
              })
            }
          >
            Remove
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AddMember({
  repo,
  allowed,
  reason,
  admin,
  existing,
}: {
  repo: string
  allowed: boolean
  reason: string | null
  admin: boolean
  existing: Member[]
}) {
  const users = useUsers({ enabled: allowed })
  const setMember = useSetMember(repo)
  const [email, setEmail] = useState('')
  const [userId, setUserId] = useState<string>(NONE)
  const [role, setRole] = useState<Role>('member')
  const [error, setError] = useState<string | null>(null)
  const memberIds = new Set(existing.map((m) => m.user_id).filter(Boolean))
  const candidates = (users.data ?? []).filter((u) => !memberIds.has(u.id))
  const picked = userId !== NONE

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setError(null)
    const mail = email.trim()
    if (!picked && !/^[^\s@]+@[^\s@]+$/.test(mail)) {
      setError('Enter an email address or pick someone who has signed in')
      return
    }
    const body: SetMemberBody = picked ? { user_id: userId, role } : { email: mail, role }
    setMember.mutate(body, {
      onSuccess: (m) => {
        toast({ variant: 'success', title: `Added ${displayName(m)} as ${ROLE_LABEL[m.role]}` })
        setEmail('')
        setUserId(NONE)
        setRole('member')
      },
      onError: (err) => setError(errorMessage(err)),
    })
  }

  return (
    <Panel title="Add a member">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto_auto]">
          <Field label="Email" error={error ?? undefined}>
            <Input
              type="email"
              value={email}
              placeholder="name@example.com"
              disabled={!allowed || picked}
              onChange={(e) => {
                setEmail(e.target.value)
                setError(null)
              }}
            />
          </Field>
          <span className="pb-3 font-mono text-xs text-muted">or</span>
          <Field label="Someone who has signed in">
            <Select
              value={userId}
              onValueChange={(v) => {
                setUserId(v)
                if (v !== NONE) setEmail('')
                setError(null)
              }}
              disabled={!allowed || !candidates.length}
            >
              <SelectTrigger aria-label="Someone who has signed in">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Nobody picked</SelectItem>
                {candidates.map((u) => (
                  <SelectItem key={u.id} value={u.id}>
                    {u.name}
                    {u.email ? ` · ${u.email}` : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Role">
            <RoleSelect value={role} onChange={setRole} disabled={!allowed} admin={admin} label="Role for the new member" compact={false} />
          </Field>
          <div>
            <Tip content={allowed ? undefined : (reason ?? undefined)}>
              <Button type="submit" variant="primary" disabled={!allowed || (!picked && !email.trim())} loading={setMember.isPending}>
                Add
              </Button>
            </Tip>
          </div>
        </div>
        <p className="text-xs text-muted">
          Someone added by email gets the role when they sign in with that (verified) email.
          {users.data && !users.data.length ? ' Nobody has signed in yet.' : ''}
          {users.data && users.data.length > 0 && !candidates.length ? ' Everyone who has signed in is already a member.' : ''}
          {!admin && allowed ? ` ${SUPERUSER_REASON}.` : ''}
        </p>
      </form>
    </Panel>
  )
}
