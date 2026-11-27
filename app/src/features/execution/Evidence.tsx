import type { Scores } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Panel, Tip } from '@/ui'

const PLACEHOLDER_TIP = 'Made-up numbers until real scoring exists'

export function PlaceholderBadge() {
  return (
    <Tip content={PLACEHOLDER_TIP}>
      <Badge variant="outline" tabIndex={0} aria-label={`Placeholder: ${PLACEHOLDER_TIP}`}>
        Placeholder
      </Badge>
    </Tip>
  )
}

const TIER: Record<string, 'positive' | 'attention' | 'critical'> = { low: 'positive', medium: 'attention', high: 'critical' }

function TierBadge({ tier }: { tier: string }) {
  return <Badge variant={TIER[tier] ?? 'neutral'}>{tier} risk</Badge>
}

function Row({ label, passed, total }: { label: string; passed: number; total: number }) {
  const ok = passed === total
  return (
    <tr className="border-b border-line last:border-0">
      <th scope="row" className="py-2 text-left font-normal">
        {label}
      </th>
      <td className="py-2 text-right tabular-nums">
        {passed} / {total}
      </td>
      <td className="py-2 pl-3 text-right">
        <Badge variant={ok ? 'positive' : 'critical'}>{ok ? 'passed' : `${total - passed} failed`}</Badge>
      </td>
    </tr>
  )
}

/** Verification evidence: only rendered for Completed items (FR-07.1). Always placeholder. */
export function Evidence({ scores, className }: { scores: Scores; className?: string }) {
  const t = scores.tests
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <Panel title="Test execution matrix" actions={<PlaceholderBadge />}>
        <table className="w-full font-mono text-xs">
          <tbody>
            <Row label="Unit tests" {...t.unit} />
            <Row label="Integration" {...t.integration} />
            <Row label="E2E tests" {...t.e2e} />
            <tr>
              <th scope="row" className="py-2 text-left font-normal">
                Security / Lint
              </th>
              <td />
              <td className="py-2 pl-3 text-right">
                <Badge variant={t.security_lint.passed ? 'positive' : 'critical'}>
                  {t.security_lint.passed ? 'passed' : 'failed'}
                </Badge>
              </td>
            </tr>
          </tbody>
        </table>
      </Panel>
      <Panel title="Merge danger score" actions={<PlaceholderBadge />}>
        <div className="flex items-end justify-between gap-3">
          <p className="font-mono text-display font-bold tabular-nums">
            {scores.merge_danger.score}
            <span className="text-sm text-muted"> / 100</span>
          </p>
          <TierBadge tier={scores.merge_danger.tier} />
        </div>
      </Panel>
      <Panel title="Blast radius" actions={<PlaceholderBadge />}>
        <div className="flex items-end justify-between gap-3">
          <p className="font-mono text-display font-bold tabular-nums">
            {scores.blast_radius.services}
            <span className="text-sm text-muted"> services</span>
          </p>
          <TierBadge tier={scores.blast_radius.tier} />
        </div>
      </Panel>
    </div>
  )
}
