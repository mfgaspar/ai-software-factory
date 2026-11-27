import type { BadgeVariant } from '@/ui'
import type { ClarityStatus, RunStatus } from '@/api/types'

/** How a clarity document's validation state reads in the checklist (docs/clarity.md#validation). */
export interface DocMeta {
  label: string
  variant: BadgeVariant
  /** Counts toward `N/M ready` (complete, or not applicable with a reason). */
  ready: boolean
}

const DOC_META: Record<string, DocMeta> = {
  complete: { label: 'Ready', variant: 'positive', ready: true },
  'n/a': { label: 'N/A', variant: 'neutral', ready: true },
  draft: { label: 'Needs Review', variant: 'attention', ready: false },
  edited: { label: 'Needs Review', variant: 'attention', ready: false },
  unapproved: { label: 'Needs Approval', variant: 'attention', ready: false },
  blocked: { label: 'Blocked', variant: 'critical', ready: false },
  'invalid-n/a': { label: 'Invalid N/A', variant: 'critical', ready: false },
  stale: { label: 'Stale', variant: 'attention', ready: false },
  missing: { label: 'Pending', variant: 'neutral', ready: false },
}

const LIVE: RunStatus[] = ['created', 'running']

/** A document's badge; while a clarity run is running, the unfinished ones read Generating. */
export function docMeta(status: string, running = false): DocMeta {
  const meta = DOC_META[status] ?? { label: status, variant: 'neutral' as const, ready: false }
  if (running && !meta.ready) return { ...meta, label: 'Generating', variant: 'info' }
  return meta
}

export function isRunning(status: RunStatus | string | null | undefined): boolean {
  return !!status && LIVE.includes(status as RunStatus)
}

export interface ClarityGate {
  /** Continue to Backlog Sync may be used. */
  open: boolean
  /** What's missing, in words (null when open). */
  missing: string | null
  passed: boolean
  merged: boolean
}

/**
 * Whether Clarity is done: the verdict is PASS and the clarity branch is merged.
 *
 * "Merged" is read from the status's `build` field, the server's pre-run check, which looks at
 * the **default branch** (docs/clarity.md#compose-build): `build.ok` is true only when the
 * default branch has `.clarity/` with a current PASS and an up-to-date constitution, i.e. the
 * clarity branch was fast-forwarded into it (auto-merge on PASS, or `clarity/merge`). `build.ok`
 * alone isn't enough (it's also true, with a warning, before clarity started), and `started`
 * stays true after a merge, so the gate is: a current PASS verdict **and** `build.ok`.
 */
export function clarityGate(status: ClarityStatus | undefined): ClarityGate {
  if (!status) return { open: false, missing: 'Loading the clarity status…', passed: false, merged: false }
  const v = status.verdict
  const passed = !!v && v.result === 'PASS' && v.current
  const merged = passed && status.build.ok && status.build.problems.length === 0
  if (!status.started || !v) {
    return { open: false, missing: 'Clarity has no verdict yet: start Clarity and validate it.', passed, merged }
  }
  if (v.result !== 'PASS') {
    const n = v.incomplete
    return {
      open: false,
      missing: `Clarity doesn't pass yet (${n} document${n === 1 ? '' : 's'} incomplete).`,
      passed,
      merged,
    }
  }
  if (!v.current) return { open: false, missing: 'The PASS verdict is out of date: validate again.', passed, merged }
  if (!merged) {
    const why = status.build.problems[0]?.message
    return { open: false, missing: `Clarity passed but isn't merged into the default branch yet: Merge it.${why ? ` ${why}` : ''}`, passed, merged }
  }
  return { open: true, missing: null, passed, merged }
}

/** The design summary item letters (docs/clarity.md, the design summary). */
export const ITEM_LETTERS: { key: string; name: string; tip: string }[] = [
  { key: 'G', name: 'Goals', tip: 'G — goals: what the project must achieve' },
  { key: 'N', name: 'Non-goals', tip: 'N — non-goals: what is deliberately left out' },
  { key: 'A', name: 'Anti-goals', tip: 'A — anti-goals: outcomes to avoid' },
  { key: 'C', name: 'Constraints', tip: 'C — constraints: limits the solution must respect' },
  { key: 'D', name: 'Decisions', tip: 'D — decisions already taken' },
  { key: 'O', name: 'Open points', tip: 'O — open points left for clarity to settle' },
]
