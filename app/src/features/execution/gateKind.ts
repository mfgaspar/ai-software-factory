/** What a review gate asks the human to look at, so the UI says it in the step's own terms. */
export interface GateKind {
  /** Heading for the reviewed document, e.g. "Plan". */
  title: string
  /** The document under review (file name), when the gate is about one. */
  doc: string | null
  /** True when the step's chat messages are clarifying questions with proposed answers. */
  clarify: boolean
  /** Label of the optional note field. */
  noteLabel: string
}

const KINDS: Record<string, GateKind> = {
  'clarify-gate': {
    title: 'Spec & clarifications', doc: 'spec.md', clarify: true,
    noteLabel: 'Clarification override or abort reason',
  },
  'review-spec': { title: 'Spec', doc: 'spec.md', clarify: false, noteLabel: 'Review note or abort reason' },
  'review-plan': { title: 'Plan', doc: 'plan.md', clarify: false, noteLabel: 'Plan feedback or abort reason' },
  'review-assessment': {
    title: 'Bug assessment', doc: 'assessment.md', clarify: false,
    noteLabel: 'Assessment feedback or abort reason',
  },
}

export function gateKind(stepId: string | null): GateKind {
  if (stepId && KINDS[stepId]) return KINDS[stepId]
  return { title: 'Step output', doc: null, clarify: false, noteLabel: 'Review note or abort reason' }
}

export function gateReviewEffects(onReject: string | null, nextStep: string | null) {
  const reject = onReject === 'abort'
    ? 'Rejecting aborts the run.'
    : onReject === 'skip'
      ? 'Rejecting skips this step and continues the run.'
      : onReject === 'retry'
        ? 'Rejecting retries this step.'
        : null
  return {
    approve: `Approving continues the run${nextStep ? ` to ${nextStep}` : ''}.`,
    reject,
  }
}

/** The path of the reviewed document: a changed file of the subject step, else one the message names. */
export function gateDocPath(kind: GateKind, files: { path: string }[], message: string | null): string | null {
  if (kind.doc) {
    const hit = files.find((f) => f.path === kind.doc || f.path.endsWith(`/${kind.doc}`))
    if (hit) return hit.path
  }
  const named = message?.match(/[\w./-]+\.md\b/g)
  if (named) return named.find((p) => !kind.doc || p.endsWith(kind.doc)) ?? named[0]
  return kind.doc ? null : (files.find((f) => f.path.endsWith('.md'))?.path ?? null)
}
