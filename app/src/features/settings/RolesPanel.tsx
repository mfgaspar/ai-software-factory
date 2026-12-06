import { Panel } from '@/ui'

/** docs/api.md's role table, compactly. Each role includes the ones below it. */
export const ROLES = [
  {
    role: 'Admin',
    scope: 'Whole server',
    can: 'Everything in every project, plus registering and removing projects, naming Superusers and reading the whole audit trail.',
  },
  {
    role: 'Superuser',
    scope: 'One project',
    can: 'Everything a Tech lead can, plus assigning Tech leads and Members, changing the project’s settings and reading its audit.',
  },
  {
    role: 'Tech lead',
    scope: 'One project',
    can: 'Everything a Member can, plus approvals: gate decisions, approving the design summary, consolidation approvals and merge.',
  },
  {
    role: 'Member',
    scope: 'One project',
    can: 'Start, resume and abort runs; start consolidation and builds; answer consolidation questions; brainstorming messages.',
  },
]

export function RolesPanel({ className }: { className?: string }) {
  return (
    <Panel title="Roles" className={className} flush>
      <dl className="divide-y divide-line">
        {ROLES.map((r) => (
          <div key={r.role} className="flex flex-col gap-0.5 px-4 py-2.5">
            <dt className="flex items-baseline justify-between gap-2">
              <span className="font-mono text-xs font-bold text-ink">{r.role}</span>
              <span className="font-mono text-caption text-muted">{r.scope}</span>
            </dt>
            <dd className="text-xs text-muted">{r.can}</dd>
          </div>
        ))}
      </dl>
      <p className="border-t border-line px-4 py-2.5 text-xs text-muted">
        Each role includes the ones below it. Everyone signed in can read every project.
      </p>
    </Panel>
  )
}
