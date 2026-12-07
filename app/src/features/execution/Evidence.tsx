import type { PassCount, Scores } from '@/api/types'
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

function Row({ label, passed, total }: { label: string } & PassCount) {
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

/** Demo test counts remain visibly marked as placeholders, not actual run evidence. */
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
            <Row label="Security / Lint" {...t.security_lint} />
          </tbody>
        </table>
      </Panel>
    </div>
  )
}
