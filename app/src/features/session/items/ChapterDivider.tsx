import type { SessionPhase } from '@/api/types'

export const PHASE_LABEL: Record<SessionPhase, string> = {
  brainstorming: 'Brainstorming',
  fidelity_consolidation: 'Fidelity Consolidation',
}

/** A rule with the chapter's name where Brainstorming or Fidelity Consolidation begins. */
export function ChapterDivider({ phase }: { phase: SessionPhase }) {
  return (
    <div role="separator" className="flex items-center gap-3 py-2 font-mono text-xs font-semibold text-muted">
      <span aria-hidden className="h-px flex-1 bg-line" />
      {PHASE_LABEL[phase]}
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  )
}
