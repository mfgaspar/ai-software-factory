import type { AuditEntry, RunEvent } from '@/api/types'
import { PROVIDERS } from '@/features/work-item-new/meta'
import type { TerminalLine } from '@/ui'

/*
 * Run events → terminal lines for the step log, and audit entries → activity text. Pure,
 * unit-tested in __tests__/logLines.test.ts.
 */

const RESULT_MAX = 400
const SUMMARY_MAX = 120

export function truncate(text: string, max: number): string {
  const t = text.replace(/\s+$/, '')
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** `12:04:31` in local time. */
export function clock(ts: string): string {
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

const SUMMARY_KEYS = ['file_path', 'path', 'command', 'pattern', 'url', 'query', 'description']

/** A tool input in a few words: its path or command when it has one, compact JSON otherwise. */
export function summarizeInput(input: unknown): string {
  if (input === null || input === undefined) return ''
  if (typeof input === 'string') return truncate(input.replace(/\s+/g, ' '), SUMMARY_MAX)
  if (typeof input === 'object' && !Array.isArray(input)) {
    const obj = input as Record<string, unknown>
    const key = SUMMARY_KEYS.find((k) => typeof obj[k] === 'string' && obj[k])
    if (key) {
      const rest = Object.keys(obj).filter((k) => k !== key && k !== 'content' && k !== 'old_string' && k !== 'new_string')
      const extra = rest.length ? ` ${rest.map((k) => `${k}=${short(obj[k])}`).join(' ')}` : ''
      return truncate(`${String(obj[key])}${extra}`, SUMMARY_MAX)
    }
  }
  try {
    return truncate(JSON.stringify(input), SUMMARY_MAX)
  } catch {
    return ''
  }
}

function short(v: unknown): string {
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return truncate(s ?? '', 32)
}

function usd(n: number | undefined | null): string {
  return `$${(n ?? 0).toFixed(4).replace(/0{1,2}$/, '')}`
}

/** One event as a terminal line, or null for events the log doesn't show. */
export function eventToLine(e: RunEvent): TerminalLine | null {
  const base = { id: e.seq, time: clock(e.ts) }
  switch (e.type) {
    case 'engine_event': {
      const ev = e.event
      switch (ev.kind) {
        case 'message':
          return { ...base, kind: 'message', text: ev.text }
        case 'tool_call': {
          const summary = summarizeInput(ev.input)
          return { ...base, kind: 'tool', text: summary ? `${ev.name} ${summary}` : ev.name }
        }
        case 'tool_result': {
          const out = truncate(String(ev.output ?? ''), RESULT_MAX)
          const took = ev.duration_ms !== null && ev.duration_ms !== undefined ? ` (${ev.duration_ms} ms)` : ''
          return ev.is_error
            ? { ...base, kind: 'error', text: `error${took}: ${out}` }
            : { ...base, kind: 'result', text: `${out}${took}` }
        }
        case 'usage_update': {
          const u = ev.usage
          return {
            ...base,
            kind: 'system',
            text: `usage · in ${u.input_tokens} · out ${u.output_tokens} · ${usd(u.cost_usd)}`,
          }
        }
        default:
          return null
      }
    }
    case 'step_started':
      return { ...base, kind: 'system', text: `▸ step ${e.step_id} started (${e.step_type})` }
    case 'step_finished':
      return {
        ...base,
        kind: e.status === 'failed' ? 'error' : 'system',
        text: `■ step ${e.step_id} ${e.status}${e.cost_usd ? ` · ${usd(e.cost_usd)}` : ''}${e.error ? ` · ${e.error}` : ''}`,
      }
    case 'engine_started':
      return {
        ...base,
        kind: 'system',
        text: `engine ${e.engine}${e.model ? ` · ${e.model}` : ''} · ${truncate(e.task, SUMMARY_MAX)}`,
      }
    case 'hook_started':
      return { ...base, kind: 'system', text: `hook ${e.event} ${e.name}` }
    case 'hook_finished':
      return {
        ...base,
        kind: e.status === 'failed' && !e.optional ? 'error' : 'system',
        text: `hook ${e.event} ${e.name} ${e.status}${e.error ? ` · ${e.error}` : ''}`,
      }
    case 'changes_recorded':
      return { ...base, kind: 'system', text: `changes · ${e.files} files · +${e.added} −${e.removed}` }
    case 'gate_waiting':
      return { ...base, kind: 'system', text: `gate ${e.step_id} waiting · ${e.message} [${e.options.join(' / ')}]` }
    case 'gate_decided':
      return { ...base, kind: 'system', text: `gate ${e.step_id} decided · ${e.choice}` }
    default:
      return null
  }
}

/** The log lines of the executions `execIds` (a step's iterations and attempts). */
export function linesFor(events: RunEvent[], execIds: string[]): TerminalLine[] {
  const ids = new Set(execIds)
  const out: TerminalLine[] = []
  for (const e of events) {
    const exec = (e as { exec_id?: unknown }).exec_id
    if (typeof exec !== 'string' || !ids.has(exec)) continue
    const line = eventToLine(e)
    if (line) out.push(line)
  }
  return out
}

/** The agent's messages for these executions (the gate's Q&A summary). */
export function messagesFor(events: RunEvent[], execIds: string[]): string[] {
  const ids = new Set(execIds)
  return events.flatMap((e) =>
    e.type === 'engine_event' && ids.has(e.exec_id) && e.event.kind === 'message' ? [e.event.text] : [],
  )
}

/** A gate was approved in this run's events. */
export function gatePassed(events: RunEvent[], audit: AuditEntry[] = []): boolean {
  if (events.some((e) => e.type === 'gate_decided' && e.choice === 'approve')) return true
  return audit.some((a) => a.action === 'work_item_gate' && a.result === 'ok' && a.detail?.choice === 'approve')
}

// ------------------------------------------------------------------ audit

const ACTIONS: Record<string, string> = {
  work_item_create: 'Created the work item',
  work_item_edit: 'Edited the work item',
  work_item_delete: 'Deleted the work item',
  work_item_start: 'Started it',
  work_item_pause: 'Paused it',
  work_item_resume: 'Resumed it',
  work_item_retry: 'Retried it',
  work_item_abort: 'Aborted it',
  work_item_gate: 'Answered the gate',
  work_item_import: 'Imported it',
}

function sentence(action: string): string {
  const s = action.replace(/^work_item_/, '').replace(/_/g, ' ')
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** `Answered the gate: approve`, `Aborted it: wrong spec`, `Imported from Jira ENG-102`, `Denied: approve`. */
export function describeAudit(entry: AuditEntry): string {
  const d = entry.detail ?? {}
  if (entry.action.startsWith('denied:')) return `Was refused: ${entry.action.slice('denied:'.length)}`
  const base = ACTIONS[entry.action] ?? sentence(entry.action)
  if (entry.action === 'work_item_gate' && typeof d.choice === 'string') return `${base}: ${d.choice}`
  if (entry.action === 'work_item_abort' && typeof d.reason === 'string') return `${base}: ${d.reason}`
  if (entry.action === 'work_item_start' && d.auto) return `${base} (auto start)`
  // An import writes one work_item_create per item: {source, source_key, import: true}.
  if (entry.action === 'work_item_create' && d.import) {
    const provider = d.source === 'rest' ? 'Web hook' : PROVIDERS.find((p) => p.value === d.source)?.short ?? (typeof d.source === 'string' ? d.source : null)
    const from = [provider, typeof d.source_key === 'string' ? d.source_key : null].filter(Boolean).join(' ')
    return from ? `Imported from ${from}` : 'Imported it'
  }
  return base
}

/** The note a person left (gate note, abort reason), if any. */
export function auditNote(entry: AuditEntry): string | null {
  const note = entry.detail?.note
  return typeof note === 'string' && note ? note : null
}

/** `just now`, `5 min ago`, `3 h ago`, `2 d ago`. */
export function relativeTime(ts: string, now = Date.now()): string {
  const t = new Date(ts).getTime()
  if (Number.isNaN(t)) return ts
  const s = Math.round((now - t) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return `${Math.round(h / 24)} d ago`
}

export function absoluteTime(ts: string): string {
  const d = new Date(ts)
  return Number.isNaN(d.getTime())
    ? ts
    : d.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'medium' })
}
