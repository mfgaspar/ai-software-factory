import { ArrowRightIcon } from '@radix-ui/react-icons'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ROLE_LABEL, useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import { usePutServerSettings, useHealth, useRepos, useServerInfo, useServerSettings } from '@/api/queries'
import { useActiveServer } from '@/api/ServersProvider'
import { Page } from '@/shell/Page'
import { projectPath } from '@/shell/format'
import { Badge, Button, Eyebrow, Field, Input, Panel, Progress, Skeleton, Tip, toast } from '@/ui'
import { RolesPanel } from './RolesPanel'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] gap-3 border-b border-line py-2 last:border-b-0">
      <dt className="font-mono text-xs text-muted">{label}</dt>
      <dd className="min-w-0 font-mono text-xs break-words text-ink">{children}</dd>
    </div>
  )
}

/** A whole number from 1 to 50, or the message why not. */
export function capacityError(text: string): string | null {
  if (!/^\d+$/.test(text.trim())) return 'Capacity is a whole number from 1 to 50'
  const n = Number(text)
  return n < 1 || n > 50 ? 'Capacity is a whole number from 1 to 50' : null
}

function ServerPanel() {
  const active = useActiveServer()
  const info = useServerInfo()
  const health = useHealth()
  const i = info.data
  return (
    <Panel title="Server">
      {!i ? (
        <Skeleton className="h-32" />
      ) : (
        <dl>
          <Row label="name">{i.name}</Row>
          <Row label="url">{active?.server.url ?? '—'}</Row>
          <Row label="version">{i.version}</Row>
          <Row label="sign-in">
            {i.auth.enabled ? (
              <span className="flex flex-col gap-0.5">
                <span>
                  <Badge variant="positive">on</Badge>
                </span>
                <span>issuer {i.auth.issuer}</span>
                <span>client id {i.auth.client_id}</span>
              </span>
            ) : (
              <Badge className="max-w-full whitespace-normal">off — every request acts as local</Badge>
            )}
          </Row>
          <Row label="health">{health.data?.status ?? '…'}</Row>
          <Row label="active runs">{health.data ? health.data.active_runs.length : '…'}</Row>
        </dl>
      )}
    </Panel>
  )
}

function CapacityPanel() {
  const { can } = useCan()
  const settings = useServerSettings()
  const put = usePutServerSettings()
  const [draft, setDraft] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const admin = can('admin')
  const data = settings.data
  const value = draft ?? (data ? String(data.capacity) : '')
  const localError = touched ? capacityError(value) : null
  const serverError = put.isError ? errorMessage(put.error) : null
  const dirty = !!data && draft !== null && draft.trim() !== String(data.capacity)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setTouched(true)
    if (capacityError(value)) return
    put.mutate(
      { capacity: Number(value) },
      {
        onSuccess: (saved) => {
          setDraft(null)
          setTouched(false)
          toast({ variant: 'success', title: `Capacity set to ${saved.capacity}` })
        },
      },
    )
  }

  return (
    <Panel title="Capacity">
      {!data ? (
        <Skeleton className="h-28" />
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <Progress
            label="Slots in use"
            value={data.slots_in_use}
            max={Math.max(data.capacity, 1)}
            valueText={`${data.slots_in_use} / ${data.capacity}`}
          />
          <div className="flex flex-wrap items-start gap-3">
            <Field label="Runs at once" error={localError ?? serverError ?? undefined} className="w-60">
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={50}
                step={1}
                value={value}
                disabled={!admin.allowed}
                onChange={(e) => {
                  setDraft(e.target.value)
                  put.reset()
                }}
                onBlur={() => setTouched(true)}
              />
            </Field>
            <Tip content={admin.allowed ? undefined : admin.reason}>
              <Button className="mt-[26px]" type="submit" variant="primary" disabled={!admin.allowed || !dirty} loading={put.isPending}>
                Save
              </Button>
            </Tip>
          </div>
          <p className="-mt-2 text-xs text-muted">
            {admin.allowed ? 'How many work item runs the scheduler starts at the same time (1–50).' : admin.reason}
          </p>
        </form>
      )}
    </Panel>
  )
}

function ProjectsPanel() {
  const repos = useRepos()
  const { me } = useCan()
  return (
    <Panel title="Projects" flush>
      {repos.isPending ? (
        <Skeleton className="m-4 h-16" />
      ) : !repos.data?.length ? (
        <p className="p-4 text-sm text-muted">No projects on this server yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {repos.data.map((r) => {
            const role = me?.repos[r.name]
            return (
              <li key={r.id}>
                <Link
                  to={projectPath(r.name, 'settings')}
                  className="flex items-center justify-between gap-3 px-4 py-3 transition-tone hover:bg-paper"
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-mono text-sm font-semibold text-ink">{r.name}</span>
                    <span className="truncate font-mono text-caption text-muted">{r.origin_url ?? r.path}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {me?.admin ? <Badge>Admin</Badge> : role ? <Badge variant="outline">{ROLE_LABEL[role]}</Badge> : null}
                    <span className="sr-only">Members and settings of {r.name}</span>
                    <ArrowRightIcon aria-hidden className="size-4 text-muted" />
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

function IdentityPanel() {
  const { me } = useCan()
  return (
    <Panel title="You">
      {!me ? (
        <Skeleton className="h-20" />
      ) : (
        <dl>
          <Row label="name">{me.name}</Row>
          {me.email && <Row label="email">{me.email}</Row>}
          <Row label="kind">{me.kind}</Row>
          <Row label="admin">{me.admin ? 'yes — every role in every project' : 'no'}</Row>
          <Row label="roles">
            {Object.keys(me.repos).length === 0 ? (
              <span className="text-muted">{me.admin ? 'not needed (Admin)' : 'none yet'}</span>
            ) : (
              <span className="flex flex-col gap-0.5">
                {Object.entries(me.repos).map(([repo, role]) => (
                  <span key={repo}>
                    {repo}: {ROLE_LABEL[role]}
                  </span>
                ))}
              </span>
            )}
          </Row>
        </dl>
      )}
    </Panel>
  )
}

/** Screen 7: server settings (/settings). */
export function ServerSettingsScreen() {
  return (
    <Page fill className="flex flex-col gap-4 desk:overflow-y-auto">
      <header className="flex flex-col gap-1.5">
        <Eyebrow>Settings</Eyebrow>
        <h1 className="text-heading font-semibold">Server settings</h1>
      </header>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_360px]">
        <div className="flex flex-col gap-4">
          <ServerPanel />
          <CapacityPanel />
        </div>
        <div className="flex flex-col gap-4">
          <ProjectsPanel />
          <IdentityPanel />
        </div>
        <RolesPanel />
      </div>
    </Page>
  )
}

export default ServerSettingsScreen
