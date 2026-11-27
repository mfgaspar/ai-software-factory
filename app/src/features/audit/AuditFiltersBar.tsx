import { useEffect, useState } from 'react'
import { refusal, useCan } from '@/api/access'
import { useRepos, useUsers } from '@/api/queries'
import {
  Button,
  Field,
  Input,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Tip,
} from '@/ui'
import { actionLabel, AUDIT_ACTIONS, SYSTEM_ACTOR_LABEL, SYSTEM_ACTORS } from './meta'
import type { useAuditFilters } from './useAuditFilters'

const ALL = '__all'
const OTHER = '__other'
/** One line, ellipsis: long project or action names don't make the row uneven. */
const TRIGGER = 'min-w-0 whitespace-nowrap [&>span]:truncate'

type Filters = ReturnType<typeof useAuditFilters>

/** A text filter that writes to the URL a moment after typing stops. */
function useDebounced(value: string, commit: (v: string) => void, ms = 350) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  useEffect(() => {
    if (draft === value) return
    const t = setTimeout(() => commit(draft.trim()), ms)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- commit is stable enough; re-run on draft
  }, [draft])
  return [draft, setDraft] as const
}

export function AuditFiltersBar({ f }: { f: Filters }) {
  const { can, me } = useCan()
  const repos = useRepos()
  const usersAllowed = can('manage_members').allowed
  const users = useUsers({ enabled: usersAllowed })
  const { values, set } = f

  const readableRepos = (repos.data ?? []).filter((r) => me?.admin || me?.repos[r.name] === 'superuser')
  const repoReason = readableRepos.length ? undefined : refusal('read_repo_audit')

  const known = new Set<string>([...SYSTEM_ACTORS, ...(users.data ?? []).map((u) => u.id)])
  const [otherOpen, setOtherOpen] = useState(false)
  const personValue = !values.user ? (otherOpen ? OTHER : ALL) : known.has(values.user) ? values.user : OTHER
  const [actor, setActor] = useDebounced(values.user, (v) => set({ user: v || null }))
  const [workItem, setWorkItem] = useDebounced(values.work_item, (v) => set({ work_item: v.toUpperCase() || null }))

  return (
    <div className="grid grid-cols-2 items-end gap-3 lg:grid-cols-[repeat(6,minmax(0,1fr))_auto]">
      <Field label="Project">
        <Select value={values.repo || ALL} onValueChange={(v) => set({ repo: v === ALL ? null : v })}>
          <Tip content={repoReason}>
            <SelectTrigger disabled={!!repoReason} aria-label="Project" className={TRIGGER}>
              <SelectValue />
            </SelectTrigger>
          </Tip>
          <SelectContent>
            <SelectItem value={ALL}>All projects</SelectItem>
            {readableRepos.map((r) => (
              <SelectItem key={r.id} value={r.name}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label="Person">
        <Select
          value={personValue}
          onValueChange={(v) => {
            setOtherOpen(v === OTHER)
            if (v !== OTHER) set({ user: v === ALL ? null : v })
          }}
        >
          <SelectTrigger aria-label="Person" className={TRIGGER}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>Everyone</SelectItem>
            {(users.data ?? []).length > 0 && (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>People</SelectLabel>
                  {(users.data ?? []).map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.name}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            )}
            <SelectSeparator />
            <SelectGroup>
              <SelectLabel>System</SelectLabel>
              {SYSTEM_ACTORS.map((a) => (
                <SelectItem key={a} value={a}>
                  {SYSTEM_ACTOR_LABEL[a]}
                </SelectItem>
              ))}
            </SelectGroup>
            <SelectSeparator />
            <SelectItem value={OTHER}>Another actor id…</SelectItem>
          </SelectContent>
        </Select>
      </Field>
      {personValue === OTHER && (
        <Field label="Actor id">
          <Input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="issuer|sub" />
        </Field>
      )}

      <Field label="Action">
        <Select value={values.action || ALL} onValueChange={(v) => set({ action: v === ALL ? null : v })}>
          <SelectTrigger aria-label="Action" className={TRIGGER}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All actions</SelectItem>
            <SelectSeparator />
            {AUDIT_ACTIONS.map((a) => (
              <SelectItem key={a} value={a}>
                {actionLabel(a)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>

      <Field label="Work item">
        <Input value={workItem} onChange={(e) => setWorkItem(e.target.value)} placeholder="CB-12" />
      </Field>
      <Field label="From">
        <Input type="date" value={values.from} max={values.to || undefined} onChange={(e) => set({ from: e.target.value })} />
      </Field>
      <Field label="To">
        <Input type="date" value={values.to} min={values.from || undefined} onChange={(e) => set({ to: e.target.value })} />
      </Field>
      <Button
        variant="ghost"
        className="col-span-2 lg:col-span-1"
        disabled={!f.active && !otherOpen}
        onClick={() => {
          setOtherOpen(false)
          f.clear()
        }}
      >
        Clear filters
      </Button>
    </div>
  )
}
