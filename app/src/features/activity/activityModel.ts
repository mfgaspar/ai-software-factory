import type { GrillEvent, RunEvent } from '@/api/types'

export type ActivityCategory = 'read' | 'search' | 'command' | 'file_change' | 'subagent' | 'web' | 'other'
export type ActivityState = 'running' | 'done' | 'failed' | 'stopped'

export interface ActivityResult {
  summary?: string
  detail?: string
  error?: string
}

export interface ActivityChange {
  added: number
  removed: number
  preview?: string[]
}

export interface ActivityEntry {
  id: string
  category: ActivityCategory
  label: string
  state: ActivityState
  path?: string
  description?: string
  durationMs?: number
  result?: ActivityResult
  change?: ActivityChange
  subagent?: boolean
  count?: number
}

const MAX_LABEL = 100
const MAX_DESCRIPTION = 120
const MAX_RESULT = 500
const MAX_ERROR = 300

function clean(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\p{Cc}/gu, (character) => character === '\n' || character === '\t' ? character : ' ').trim()
  return text ? text.slice(0, max) : undefined
}

function cleanSingleLine(value: unknown, max: number): string | undefined {
  const text = clean(value, max)?.replace(/\s+/g, ' ')
  return text || undefined
}

function finiteNonNegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function safeCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined
}

function grillCategory(payload: Record<string, unknown>): ActivityCategory {
  const category = payload.category
  if (
    category === 'read' ||
    category === 'search' ||
    category === 'command' ||
    category === 'file_change' ||
    category === 'subagent' ||
    category === 'web' ||
    category === 'other'
  ) return category

  const label = cleanSingleLine(payload.label, MAX_LABEL)?.toLowerCase()
  if (label === 'read' || label === 'read file' || label === 'view') return 'read'
  if (label === 'grep' || label === 'search files') return 'search'
  if (label === 'bash' || label === 'run command') return 'command'
  if (['edit', 'edit file', 'edit files', 'create', 'create file', 'write', 'write file'].includes(label ?? '')) {
    return 'file_change'
  }
  if (label?.includes('web')) return 'web'
  if (label?.includes('subagent')) return 'subagent'
  return 'other'
}

function grillLabel(category: ActivityCategory, rawLabel: unknown): string {
  const label = cleanSingleLine(rawLabel, MAX_LABEL)
  if (category === 'read') return 'Read file'
  if (category === 'search') return 'Search files'
  if (category === 'command') return 'Run command'
  if (category === 'subagent') return 'Delegate to subagent'
  if (category === 'web') return label === 'Fetch web page' ? label : 'Search the web'
  if (category === 'file_change') {
    if (['Create file', 'Edit file', 'Edit files', 'Write file'].includes(label ?? '')) return label!
    return 'Change file'
  }
  if (label === 'glob' || label === 'Find files') return 'Find files'
  if (label === 'ls' || label === 'List files') return 'List files'
  return 'Agent action'
}

function activityState(value: unknown): ActivityState {
  if (value === 'done' || value === 'completed') return 'done'
  if (value === 'failed') return 'failed'
  if (value === 'stopped') return 'stopped'
  return 'running'
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function grillChange(value: unknown): ActivityChange | undefined {
  const change = object(value)
  if (!change) return undefined
  const added = finiteNonNegative(change.added)
  const removed = finiteNonNegative(change.removed)
  if (added === undefined || removed === undefined) return undefined
  const preview = Array.isArray(change.preview)
    ? change.preview.flatMap((line) => {
      const text = clean(line, 240)
      return text ? [text] : []
    }).slice(0, 6)
    : undefined
  return { added, removed, ...(preview?.length ? { preview } : {}) }
}

function resultFromGrill(
  value: unknown,
  state: ActivityState,
  category: ActivityCategory,
): ActivityResult | undefined {
  const result = object(value)
  if (!result) return undefined
  const hits = finiteNonNegative(result.hits)
  const code = typeof result.exit_code === 'number' && Number.isInteger(result.exit_code)
    ? result.exit_code
    : undefined
  let detail = category === 'command' || category === 'file_change'
    ? clean(result.output, MAX_RESULT)
    : undefined
  if (detail) detail = detail.replace(/^exit code:?\s*-?\d+\s*/i, '').trim() || undefined
  const rawError = clean(result.error, MAX_ERROR)?.replace(/^exit code:?\s*-?\d+\s*/i, '').trim()
  let error: string | undefined
  if (category === 'search') {
    if (state === 'failed' && (rawError || clean(result.output, MAX_ERROR))) error = 'Search failed'
  } else {
    error = rawError ||
      (category === 'command' && state === 'failed'
        ? clean(result.output, MAX_ERROR)?.replace(/^exit code:?\s*-?\d+\s*/i, '').trim()
        : undefined)
  }
  const summary = hits !== undefined
    ? `${Math.floor(hits)} ${hits === 1 ? 'hit' : 'hits'}`
    : category !== 'command' || code === undefined
      ? undefined
      : `Exit status: ${code}`
  if (!summary && !detail && !error) return undefined
  return {
    ...(summary ? { summary } : {}),
    ...(detail ? { detail } : {}),
    ...(error ? { error } : {}),
  }
}

/** Converts one Grill source event to the shared, presentation-safe activity shape. */
export function normalizeGrillActivity(event: GrillEvent): ActivityEntry | null {
  if (event.kind !== 'activity' || !object(event.payload)) return null
  const payload = event.payload
  const category = grillCategory(payload)
  const state = activityState(payload.state)
  const path = cleanSingleLine(payload.path, 240)
  const description = cleanSingleLine(payload.description, MAX_DESCRIPTION)
  const durationMs = finiteNonNegative(payload.duration_ms)
  const count = safeCount(payload.count)
  const result = resultFromGrill(payload.result, state, category)
  const url = category === 'web' && payload.label === 'Fetch web page'
    ? cleanSingleLine(payload.url, 200)
    : undefined
  const activityResult = url
    ? { ...(result ?? {}), summary: url }
    : result
  const change = grillChange(payload.change)
  return {
    id: event.id || `grill-${event.seq}`,
    category,
    label: grillLabel(category, payload.label),
    state,
    ...(path ? { path } : {}),
    ...(description ? { description } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(activityResult ? { result: activityResult } : {}),
    ...(change ? { change } : {}),
    ...(payload.subagent === true || category === 'subagent' ? { subagent: true } : {}),
    ...(count ? { count } : {}),
  }
}

function toolCategory(name: string): ActivityCategory {
  const key = name.toLowerCase().replace(/^.*__/, '').replace(/[^a-z0-9]/g, '')
  if (['read', 'readfile', 'view', 'viewfile'].includes(key)) return 'read'
  if (['grep', 'glob', 'search', 'searchfiles', 'findfiles'].includes(key)) return 'search'
  if (['bash', 'shell', 'powershell', 'execute', 'runcommand'].includes(key)) return 'command'
  if (['write', 'writefile', 'edit', 'editfile', 'multiedit', 'create', 'createfile', 'applypatch', 'notebookedit'].includes(key)) {
    return 'file_change'
  }
  if (['task', 'agent', 'spawnagent', 'subagent'].includes(key)) return 'subagent'
  if (['websearch', 'webfetch', 'fetch', 'openurl'].includes(key)) return 'web'
  return 'other'
}

function toolLabel(category: ActivityCategory, name: string): string {
  if (category === 'read') return 'Read file'
  if (category === 'search') return 'Search files'
  if (category === 'command') return 'Run command'
  if (category === 'subagent') return 'Delegate to subagent'
  if (category === 'web') return name.toLowerCase().includes('fetch') ? 'Fetch web page' : 'Search the web'
  if (category === 'file_change') {
    const key = name.toLowerCase().replace(/^.*__/, '').replace(/[^a-z]/g, '')
    if (key.includes('create')) return 'Create file'
    if (key.includes('write')) return 'Write file'
    if (key.includes('edit') || key.includes('patch')) return 'Edit file'
    return 'Change file'
  }
  const safeName = cleanSingleLine(name.replace(/^.*__/, ''), MAX_LABEL)
  return safeName ? `Use ${safeName}` : 'Use tool'
}

function firstString(input: unknown, keys: string[], max: number): string | undefined {
  const values = object(input)
  if (!values) return undefined
  for (const key of keys) {
    const candidate = cleanSingleLine(values[key], max)
    if (candidate) return candidate
  }
  return undefined
}

function inputChange(input: unknown): ActivityChange | undefined {
  const values = object(input)
  if (!values) return undefined
  const edits = [values, ...(Array.isArray(values.edits) ? values.edits.map(object).filter((v): v is Record<string, unknown> => !!v) : [])]
  let added = 0
  let removed = 0
  let found = false
  for (const edit of edits) {
    for (const [oldKey, newKey] of [['old_string', 'new_string'], ['old_str', 'new_str']] as const) {
      if (typeof edit[oldKey] === 'string' || typeof edit[newKey] === 'string') {
        removed += typeof edit[oldKey] === 'string' ? edit[oldKey].split('\n').filter(Boolean).length : 0
        added += typeof edit[newKey] === 'string' ? edit[newKey].split('\n').filter(Boolean).length : 0
        found = true
      }
    }
  }
  if (!found) {
    const body = typeof values.content === 'string' ? values.content : typeof values.file_text === 'string' ? values.file_text : undefined
    if (body === undefined) return undefined
    added = body.split('\n').filter(Boolean).length
  }
  return { added, removed }
}

function runResult(result: Record<string, unknown>, category: ActivityCategory, change?: ActivityChange): ActivityResult | undefined {
  const output = clean(result.output, MAX_RESULT)
  const status = output?.match(/^exit code:?\s*(-?\d+)\s*/i)
  const code = status ? Number(status[1]) : undefined
  const remainder = output?.replace(/^exit code:?\s*-?\d+\s*/i, '').trim()
  if (category === 'search') {
    if (result.is_error === true) {
      return { error: 'Search failed' }
    }
    const lines = (output ?? '').split('\n').map((line) => line.trim()).filter(Boolean)
    const noHits = /^\s*(no (files|matches|results)|0 (files|matches|results))/i.test(lines[0] ?? '')
    return { summary: `${noHits || !lines.length ? 0 : lines.length} ${noHits || lines.length !== 1 ? 'hits' : 'hit'}` }
  }
  if (category === 'command') {
    const error = result.is_error === true ? clean(remainder || output, MAX_ERROR) : undefined
    const detailLines = (remainder ?? '').split('\n').map((line) => line.trim()).filter(Boolean).slice(-6)
    const detail = clean(detailLines.join('\n'), MAX_RESULT)
    if (code === undefined && !detail && !error) return undefined
    return {
      ...(code !== undefined ? { summary: `Exit status: ${code}` } : {}),
      ...(detail ? { detail } : {}),
      ...(error ? { error } : {}),
    }
  }
  if (category === 'file_change') {
    const preview = change ? undefined : clean(output, MAX_RESULT)
    return preview ? { detail: preview } : undefined
  }
  return result.is_error === true && output
    ? { error: clean(output, MAX_ERROR) }
    : undefined
}

/**
 * Converts engine tool calls to shared activity rows, pairing each call with its outcome before
 * returning entries. Call order is retained; unmatched calls remain in the running state.
 */
export function normalizeRunActivities(events: RunEvent[], execIds: string[]): ActivityEntry[] {
  const selected = new Set(execIds)
  const calls = new Map<string, { event: RunEvent; body: Record<string, unknown>; execId: string; callId: string }>()
  const results = new Map<string, Record<string, unknown>>()
  const key = (execId: string, callId: string) => `${execId}\u0000${callId}`

  for (const event of events) {
    if (
      event.type !== 'engine_event' ||
      typeof event.exec_id !== 'string' ||
      !selected.has(event.exec_id) ||
      !object(event.event)
    ) continue
    const body = event.event as unknown as Record<string, unknown>
    if (body.kind === 'tool_call') {
      const callId = typeof body.call_id === 'string' && body.call_id ? body.call_id : `seq-${event.seq}`
      calls.set(key(event.exec_id, callId), { event, body, execId: event.exec_id, callId })
    } else if (body.kind === 'tool_result' && typeof body.call_id === 'string' && body.call_id) {
      results.set(key(event.exec_id, body.call_id), body)
    }
  }

  return [...calls.values()]
    .sort((a, b) => a.event.seq - b.event.seq)
    .map(({ event, body, execId, callId }) => {
      const rawName = typeof body.name === 'string' ? cleanSingleLine(body.name, MAX_LABEL) : undefined
      const name = rawName || ''
      const category = toolCategory(name)
      const resultBody = results.get(key(execId, callId))
      const state: ActivityState = !resultBody
        ? 'running'
        : resultBody.is_error === true
          ? 'failed'
          : 'done'
      const input = body.input
      const path = category === 'read' || category === 'file_change'
        ? firstString(input, ['file_path', 'path'], 240)
        : undefined
      const change = category === 'file_change' ? inputChange(input) : undefined
      const durationMs = resultBody ? finiteNonNegative(resultBody.duration_ms) : undefined
      const result = resultBody ? runResult(resultBody, category, change) : undefined
      return {
        id: `run-${event.seq}`,
        category,
        label: toolLabel(category, name),
        state,
        ...(path ? { path } : {}),
        ...(durationMs !== undefined ? { durationMs } : {}),
        ...(result ? { result } : {}),
        ...(change ? { change } : {}),
        ...(category === 'subagent' ? { subagent: true } : {}),
      }
    })
}

/** A concise group label shared by the conversation and the step log. */
export function summarizeActivityEntries(entries: ActivityEntry[]): string {
  const counts: Record<ActivityCategory, number> = {
    read: 0,
    search: 0,
    command: 0,
    file_change: 0,
    subagent: 0,
    web: 0,
    other: 0,
  }
  let failures = 0
  let durationMs = 0
  for (const entry of entries) {
    counts[entry.category] += entry.count ?? 1
    if (entry.state === 'failed') failures += 1
    durationMs += entry.durationMs ?? 0
  }
  const parts: string[] = []
  if (counts.read) parts.push(`Read ${pluralize(counts.read, 'file')}`)
  if (counts.search) parts.push(`Searched for ${pluralize(counts.search, 'phrase')}`)
  if (counts.command) parts.push(`Ran ${pluralize(counts.command, 'command')}`)
  if (counts.file_change) parts.push(`Changed ${pluralize(counts.file_change, 'file')}`)
  if (counts.subagent) parts.push(`Delegated ${pluralize(counts.subagent, 'task')}`)
  if (counts.web) parts.push(`${pluralize(counts.web, 'web lookup')}`)
  if (counts.other) parts.push(`${counts.other} ${counts.other === 1 ? 'other step' : 'other steps'}`)
  if (failures) parts.push(`${failures} failed`)
  if (durationMs) parts.push(formatDuration(durationMs))
  return parts.join(' · ') || 'Agent activity'
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function formatDuration(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
}
