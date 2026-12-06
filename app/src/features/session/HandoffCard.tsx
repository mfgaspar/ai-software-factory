import { useId } from 'react'
import type { HandoffChoice, SessionItem } from '@/api/types'
import { Button, Tip } from '@/ui'
import { MarkdownContent } from '@/ui/MarkdownContent'
import type { CanAnswer } from './QuestionCard'

type Handoff = Extract<SessionItem, { kind: 'handoff' }>

function decisionText(decision: NonNullable<Handoff['payload']['decision']>): string {
  if (decision.choice === 'start') return `Fidelity Consolidation started by ${decision.by ?? 'someone'}`
  return `${decision.by ?? 'Someone'} chose to keep talking`
}

/**
 * Compose's proposal to move on: what was agreed (read-only), what the reviewer fixed, and
 * the person's choice. Decided cards show the choice and who made it; read-only cards
 * (an archived session) show no buttons.
 */
export function HandoffCard({
  item,
  onDecide,
  canDecide = { allowed: true, reason: null },
  pending = null,
  readOnly = false,
}: {
  item: Handoff
  onDecide: (choice: HandoffChoice) => void
  canDecide?: CanAnswer
  /** The choice being sent. */
  pending?: HandoffChoice | null
  readOnly?: boolean
}) {
  const { recap_markdown, fixes, decision } = item.payload
  const uid = useId()
  const disabled = !canDecide.allowed || pending !== null
  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="flex flex-col gap-3 rounded-control border border-ink bg-card p-4"
    >
      <h3 id={`${uid}-title`} className="font-mono text-sm font-bold">
        Ready for Fidelity Consolidation?
      </h3>
      <MarkdownContent text={recap_markdown} className="text-sm" />
      {fixes.length > 0 && (
        <div className="flex flex-col gap-1">
          <h4 id={`${uid}-fixes`} className="font-mono text-xs font-semibold text-muted">
            Reviewer fixes
          </h4>
          <ul aria-labelledby={`${uid}-fixes`} className="list-disc pl-5 text-sm text-muted">
            {fixes.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {decision ? (
        <p className="text-xs text-muted">{decisionText(decision)}</p>
      ) : (
        !readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={disabled}
              loading={pending === 'keep_talking'}
              onClick={() => onDecide('keep_talking')}
            >
              Keep talking
            </Button>
            <Tip content={canDecide.allowed ? undefined : canDecide.reason}>
              <Button variant="primary" disabled={disabled} loading={pending === 'start'} onClick={() => onDecide('start')}>
                Start Fidelity Consolidation
              </Button>
            </Tip>
            {!canDecide.allowed && canDecide.reason && <span className="text-xs text-muted">{canDecide.reason}</span>}
          </div>
        )
      )}
    </section>
  )
}
