import type { WorkflowDefinition, WorkflowStepDef } from '@/api/types'

/** The labels the graph and inspector use for each step type. */
export const TYPE_LABEL: Record<string, string> = {
  command: 'command',
  prompt: 'prompt',
  shell: 'shell',
  gate: 'gate',
  if: 'if',
  'do-while': 'do-while',
  workflow: 'workflow',
}

export const typeLabel = (type: string) => TYPE_LABEL[type] ?? type

/** A step's nested branches, in the order they run: `then`/`else` of an if, the body of a do-while. */
export function branchesOf(step: WorkflowStepDef): { key: 'then' | 'else' | 'steps'; steps: WorkflowStepDef[] }[] {
  if (step.type === 'if') {
    const out: { key: 'then' | 'else'; steps: WorkflowStepDef[] }[] = [{ key: 'then', steps: step.then ?? [] }]
    if (step.else?.length) out.push({ key: 'else', steps: step.else })
    return out
  }
  if (step.type === 'do-while') return [{ key: 'steps', steps: step.steps ?? [] }]
  return []
}

/** Every step id, depth first, in the order the graph draws them. */
export function stepIds(steps: WorkflowStepDef[]): string[] {
  return steps.flatMap((s) => [s.id, ...branchesOf(s).flatMap((b) => stepIds(b.steps))])
}

export function findStep(steps: WorkflowStepDef[], id: string | null | undefined): WorkflowStepDef | null {
  if (!id) return null
  for (const s of steps) {
    if (s.id === id) return s
    for (const b of branchesOf(s)) {
      const hit = findStep(b.steps, id)
      if (hit) return hit
    }
  }
  return null
}

/** `{{ inputs.reasoning }}`: a value the run works out from inputs or context. */
export const isExpression = (v: unknown): v is string => typeof v === 'string' && v.includes('{{')

/** Step fields that are noise at their default value. */
const STEP_DEFAULTS: Record<string, unknown> = {
  quiet: false,
  continue_on_error: false,
  strict: false,
  capture: true,
  output_format: 'text',
  capture_max_bytes: 1_000_000,
}
const STEP_FIRST = ['id', 'type', 'name', 'description']

function isEmpty(v: unknown): boolean {
  if (v === null || v === undefined) return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object') return Object.keys(v as object).length === 0
  return false
}

function prune(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => prune(v))
  if (!value || typeof value !== 'object') return value
  const obj = value as Record<string, unknown>
  const isStep = typeof obj.id === 'string' && typeof obj.type === 'string'
  const keys = isStep
    ? [...STEP_FIRST.filter((k) => k in obj), ...Object.keys(obj).filter((k) => !STEP_FIRST.includes(k))]
    : Object.keys(obj)
  const out: Record<string, unknown> = {}
  for (const k of keys) {
    if (isStep && k in STEP_DEFAULTS && obj[k] === STEP_DEFAULTS[k]) continue
    const v = prune(obj[k])
    if (isEmpty(v)) continue
    out[k] = v
  }
  return out
}

/**
 * The definition as YAML would read it: nulls, empty maps and default step flags left out,
 * each step's `id` and `type` first. Inputs keep their `required`/`default` as the server sent them.
 */
export function readableDefinition(def: WorkflowDefinition): Record<string, unknown> {
  const { inputs, ...rest } = def
  const pruned = prune(rest) as Record<string, unknown>
  // Inputs: keep `required: false` and `default: false` (they say something), drop nulls.
  const cleanInputs = Object.fromEntries(
    Object.entries(inputs ?? {}).map(([name, input]) => [
      name,
      Object.fromEntries(Object.entries(input).filter(([, v]) => v !== null && v !== undefined)),
    ]),
  )
  const ordered: Record<string, unknown> = {}
  for (const k of ['schema_version', 'workflow', 'requires']) if (k in pruned) ordered[k] = pruned[k]
  if (Object.keys(cleanInputs).length) ordered.inputs = cleanInputs
  for (const [k, v] of Object.entries(pruned)) if (!(k in ordered)) ordered[k] = v
  return ordered
}

/** 1-based line of `id: <stepId>` in the YAML text, or null. */
export function lineOfStep(yamlText: string, stepId: string): number | null {
  const lines = yamlText.split('\n')
  const want = new RegExp(`^\\s*(?:-\\s+)?id:\\s*["']?${stepId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']?\\s*$`)
  const i = lines.findIndex((l) => want.test(l))
  return i < 0 ? null : i + 1
}
