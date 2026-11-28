import type { ExecStatus, RunStep, WorkflowDefinition, WorkflowStepDef } from '@/api/types'

/*
 * The pipeline stepper's model: the workflow definition's steps, in order, merged with the
 * run's step executions (a flat list nested only through parent_exec_id). Pure functions,
 * unit-tested in __tests__/pipeline.test.ts.
 */

export type CardStatus = ExecStatus | 'pending'

/** One card of the stepper: a leaf step of the workflow (containers are flattened). */
export interface StepCard {
  /** The step's id in the workflow (unique within it). */
  id: string
  type: string
  /** `compose-specify` for command steps; null otherwise. */
  command: string | null
  status: CardStatus
  /** Every execution of this step, oldest first (loop iterations, attempts). */
  execs: RunStep[]
  /** Model and engine of the latest execution (or the definition's literal ones). */
  model: string | null
  engine: string | null
  /** Summed over executions; null when nothing ran yet. */
  durationMs: number | null
  costUsd: number
  /** Inside a do-while: how many iterations ran, and the maximum. */
  iterations: number | null
  maxIterations: number | null
  /** Gate steps: options and what a reject does. */
  gate: { options: string[]; onReject: string; message: string } | null
  /** Id of the do-while this step loops in, if any. */
  loop: string | null
}

export interface StepGroup {
  /** `1. specify & clarify`. */
  label: string
  /** Top-level step ids the group covers. */
  ids: string[]
  cards: StepCard[]
}

/**
 * The design's five stages of the automated workflow, by top-level step id. A definition whose
 * top-level steps match none of these is grouped one stage per top-level step.
 */
export const STAGES: { name: string; ids: string[] }[] = [
  { name: 'specify & clarify', ids: ['constitution', 'specify', 'clarify'] },
  { name: 'plan & tasks', ids: ['plan', 'skills', 'checklist', 'tasks'] },
  { name: 'analyze', ids: ['analyze'] },
  { name: 'implement', ids: ['implement'] },
  { name: 'converge-loop', ids: ['converge-loop', 'converged-check'] },
]

const FINISHED: ExecStatus[] = ['completed', 'failed', 'skipped', 'aborted']

/** A literal value, not a `{{ template }}`. */
function literal(v: string | null | undefined): string | null {
  if (!v) return null
  return v.includes('{{') ? null : v
}

interface Leaf {
  def: WorkflowStepDef
  /** Containers above it, innermost last. */
  parents: WorkflowStepDef[]
  loop: (WorkflowStepDef & { type: 'do-while' }) | null
}

function leaves(def: WorkflowStepDef, parents: WorkflowStepDef[] = [], loop: Leaf['loop'] = null): Leaf[] {
  if (def.type === 'if') {
    const kids = [...(def.then ?? []), ...(def.else ?? [])]
    return kids.flatMap((k) => leaves(k, [...parents, def], loop))
  }
  if (def.type === 'do-while') {
    return def.steps.flatMap((k) => leaves(k, [...parents, def], def))
  }
  return [{ def, parents, loop }]
}

function byStepId(steps: RunStep[]): Map<string, RunStep[]> {
  const m = new Map<string, RunStep[]>()
  for (const s of steps) {
    const list = m.get(s.step_id)
    if (list) list.push(s)
    else m.set(s.step_id, [s])
  }
  return m
}

function cardFrom(
  id: string,
  type: string,
  execs: RunStep[],
  opts: { def?: WorkflowStepDef; parentExecs?: RunStep[]; loop?: Leaf['loop']; runCompleted?: boolean } = {},
): StepCard {
  const { def, parentExecs = [], loop = null, runCompleted = false } = opts
  const latest = execs[execs.length - 1]
  let status: CardStatus
  if (latest) status = latest.status
  else if (runCompleted || parentExecs.some((p) => FINISHED.includes(p.status))) status = 'skipped'
  else status = 'pending'
  const ran = execs.filter((e) => e.duration_ms !== null)
  const defEngine = def && 'engine' in def ? literal(def.engine) : null
  const defModel = def && 'model' in def ? literal(def.model) : null
  const iterations = loop ? new Set(execs.map((e) => e.iteration ?? 1)).size : null
  return {
    id,
    type,
    command: def?.type === 'command' ? def.command : null,
    status,
    execs,
    model: [...execs].reverse().find((e) => e.model)?.model ?? defModel,
    engine: [...execs].reverse().find((e) => e.engine)?.engine ?? defEngine,
    durationMs: ran.length ? ran.reduce((n, e) => n + (e.duration_ms ?? 0), 0) : null,
    costUsd: execs.reduce((n, e) => n + (e.cost_usd ?? 0), 0),
    iterations,
    maxIterations: loop ? loop.max_iterations : null,
    gate:
      def?.type === 'gate' ? { options: def.options, onReject: def.on_reject, message: def.message } : null,
    loop: loop?.id ?? null,
  }
}

/**
 * Group top-level ids into stages (the design's five when they match, else one per step).
 * `converged-check` alone doesn't count as a match: the bugfix workflows end with one too.
 */
export function stagesFor(topIds: string[]): { label: string; ids: string[] }[] {
  const known = new Set(STAGES.flatMap((s) => s.ids).filter((id) => id !== 'converged-check'))
  const matches = topIds.some((id) => known.has(id))
  const out: { name: string; ids: string[] }[] = []
  if (matches) {
    for (const id of topIds) {
      const stage = STAGES.find((s) => s.ids.includes(id))
      const name = stage?.name ?? id
      const last = out[out.length - 1]
      if (last && last.name === name) last.ids.push(id)
      else if (stage && out.some((g) => g.name === name)) out.find((g) => g.name === name)!.ids.push(id)
      else out.push({ name, ids: [id] })
    }
  } else {
    for (const id of topIds) out.push({ name: id, ids: [id] })
  }
  return out.map((g, i) => ({ label: `${i + 1}. ${g.name}`, ids: g.ids }))
}

/**
 * The stepper: groups of cards in workflow order. With a definition, every step shows (also
 * the ones not run yet); without one, the run's executed steps (leaves of the parent tree).
 */
export function buildPipeline(
  definition: WorkflowDefinition | null | undefined,
  runSteps: RunStep[],
  /** The run completed: steps it never ran were skipped (not still pending). */
  runCompleted = false,
): StepGroup[] {
  const execsById = byStepId(runSteps)
  if (definition) {
    const seen = new Set<string>()
    const tops = definition.steps
    const groups = stagesFor(tops.map((t) => t.id))
    const cardsFor = (top: WorkflowStepDef): StepCard[] =>
      leaves(top).map(({ def, parents, loop }) => {
        seen.add(def.id)
        const parentExecs = parents.flatMap((p) => execsById.get(p.id) ?? [])
        return cardFrom(def.id, def.type, execsById.get(def.id) ?? [], { def, parentExecs, loop, runCompleted })
      })
    const out: StepGroup[] = groups.map((g) => ({
      label: g.label,
      ids: g.ids,
      cards: g.ids.flatMap((id) => {
        const top = tops.find((t) => t.id === id)
        return top ? cardsFor(top) : []
      }),
    }))
    // Steps the run executed that the definition doesn't know (a changed workflow): append.
    const known = new Set<string>()
    const walk = (d: WorkflowStepDef) => {
      known.add(d.id)
      if (d.type === 'if') [...(d.then ?? []), ...(d.else ?? [])].forEach(walk)
      if (d.type === 'do-while') d.steps.forEach(walk)
    }
    tops.forEach(walk)
    const extraLeaves = leafExecs(runSteps).filter((id) => !known.has(id) && !seen.has(id))
    if (extraLeaves.length) {
      out.push({
        label: `${out.length + 1}. other`,
        ids: extraLeaves,
        cards: extraLeaves.map((id) => cardFrom(id, execsById.get(id)![0].type, execsById.get(id)!)),
      })
    }
    return out
  }
  // No definition: top-level executions are the groups, their leaf descendants the cards.
  const tops = runSteps.filter((s) => !s.parent_exec_id)
  const topIds = [...new Set(tops.map((s) => s.step_id))]
  return stagesFor(topIds).map((g) => ({
    label: g.label,
    ids: g.ids,
    cards: g.ids.flatMap((id) => {
      const leafIds = leafExecs(runSteps, id)
      return leafIds.map((lid) => {
        const execs = execsById.get(lid)!
        return cardFrom(lid, execs[0].type, execs)
      })
    }),
  }))
}

const CONTAINERS = ['if', 'do-while']

/** Leaf step ids in execution order (under the top-level step `topId`, or all). */
function leafExecs(runSteps: RunStep[], topId?: string): string[] {
  const byExec = new Map(runSteps.map((s) => [s.exec_id, s]))
  const topOf = (s: RunStep): RunStep => {
    let cur = s
    for (let guard = 0; cur.parent_exec_id && guard < 50; guard++) {
      const p = byExec.get(cur.parent_exec_id)
      if (!p) break
      cur = p
    }
    return cur
  }
  const ids: string[] = []
  for (const s of runSteps) {
    if (topId && topOf(s).step_id !== topId) continue
    const hasKids = runSteps.some((k) => k.parent_exec_id === s.exec_id)
    if (CONTAINERS.includes(s.type) && hasKids) continue
    if (!ids.includes(s.step_id)) ids.push(s.step_id)
  }
  return ids
}

export function allCards(groups: StepGroup[]): StepCard[] {
  return groups.flatMap((g) => g.cards)
}

/** The card to follow by default: the running one, else the paused (gate) one. */
export function activeCard(groups: StepGroup[]): StepCard | null {
  const cards = allCards(groups)
  return cards.find((c) => c.status === 'running') ?? cards.find((c) => c.status === 'paused') ?? null
}

/** The command step right before `stepId` in the stepper (the gate's subject: clarify-run). */
export function previousCommand(groups: StepGroup[], stepId: string): StepCard | null {
  const cards = allCards(groups)
  const i = cards.findIndex((c) => c.id === stepId)
  for (let j = i - 1; j >= 0; j--) if (cards[j].type === 'command' && cards[j].execs.length) return cards[j]
  return null
}

/** `5.2s`, `1m 04s`, `—`. */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—'
  if (ms < 1000) return `${ms}ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(1)}s`
  const m = Math.floor(s / 60)
  return `${m}m ${String(Math.round(s % 60)).padStart(2, '0')}s`
}
