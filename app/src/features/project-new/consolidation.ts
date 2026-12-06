import type { ConsolidationStatus, RunStatus } from '@/api/types'

const LIVE: RunStatus[] = ['created', 'running']

export function isRunning(status: RunStatus | string | null | undefined): boolean {
  return !!status && LIVE.includes(status as RunStatus)
}

export interface ConsolidationGate {
  /** Continue to Backlog Sync may be used. */
  open: boolean
  /** What's missing, in words (null when open). */
  missing: string | null
  passed: boolean
  merged: boolean
}

/**
 * Whether Fidelity Consolidation is done: the verdict is PASS and the consolidation branch is merged.
 *
 * "Merged" is read from the status's `build` field, the server's pre-run check, which looks at
 * the **default branch** (docs/consolidation.md#compose-build): `build.ok` is true only when the
 * default branch has `.consolidation/` with a current PASS and an up-to-date constitution, i.e. the
 * consolidation branch was fast-forwarded into it (auto-merge on PASS, or `consolidation/merge`). `build.ok`
 * alone isn't enough (it's also true, with a warning, before consolidation started), and `started`
 * stays true after a merge, so the gate is: a current PASS verdict **and** `build.ok`.
 */
export function consolidationGate(status: ConsolidationStatus | undefined): ConsolidationGate {
  if (!status) return { open: false, missing: 'Loading the Fidelity Consolidation status…', passed: false, merged: false }
  const v = status.verdict
  const passed = !!v && v.result === 'PASS' && v.current
  const merged = passed && status.build.ok && status.build.problems.length === 0
  if (!status.started || !v) {
    return { open: false, missing: 'Fidelity Consolidation has no verdict yet: finish the Brainstorming and start Fidelity Consolidation.', passed, merged }
  }
  if (v.result !== 'PASS') {
    const n = v.incomplete
    return {
      open: false,
      missing: `Fidelity Consolidation doesn't pass yet (${n} document${n === 1 ? '' : 's'} incomplete).`,
      passed,
      merged,
    }
  }
  if (!v.current) return { open: false, missing: 'The PASS verdict is out of date: validate again.', passed, merged }
  if (!merged) {
    const why = status.build.problems[0]?.message
    return { open: false, missing: `Fidelity Consolidation passed but its documents aren't merged into the default branch yet: Merge them.${why ? ` ${why}` : ''}`, passed, merged }
  }
  return { open: true, missing: null, passed, merged }
}
