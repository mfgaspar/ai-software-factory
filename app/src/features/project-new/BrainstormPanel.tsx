import { CheckCircledIcon, Cross2Icon, FilePlusIcon, PaperPlaneIcon } from '@radix-ui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useCan } from '@/api/access'
import {
  qk,
  LIVE_INTERVAL,
  useAbortRun,
  useBrainstorm,
  useBrainstormMessages,
  useConn,
  useResetBrainstorm,
  useRun,
  useSendBrainstormMessage,
  useStartBrainstorm,
  useUploadDocuments,
} from '@/api/queries'
import { useRunEvents } from '@/api/sse'
import type { BrainstormMessage, BrainstormStatus, RunEvent } from '@/api/types'
import { cn } from '@/lib/cn'
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Field,
  IconButton,
  Panel,
  ScrollArea,
  Skeleton,
  Spinner,
  StatusBadge,
  Textarea,
  Tip,
} from '@/ui'
import { ChipInput } from './ChipInput'
import { ITEM_LETTERS, isRunning } from './clarity'

export const APPROVE_MESSAGE = 'I approve the design summary.'

/** What the upload accepts (the server's document types). */
const ATTACH_ACCEPT = '.md,.markdown,.txt,.rst,.adoc,.pdf,.docx,.csv,.json,.yaml,.yml,.png,.jpg,.jpeg,.gif,.svg,.webp'

function isTerminalRunStatus(status: string | null | undefined): boolean {
  return status === 'completed' || status === 'aborted'
}

/** The message with the attached files listed for the agent to read. */
export function withAttachments(message: string, attached: string[]): string {
  if (!attached.length) return message
  const list = attached.map((p) => `- ${p}`).join('\n')
  const intro = message || 'Please read the attached files.'
  return `${intro}\n\nAttached files (read them before you reply):\n${list}`
}

type ChatEvent = Extract<RunEvent, { turn: number; text: string }>

function isChatEvent(e: RunEvent): e is ChatEvent {
  return e.type === 'person_message' || e.type === 'agent_reply'
}

function parseBrainstormOptions(text: string): { body: string; options: string[] } {
  const match = /(?:^|\r?\n)Options:\r?\n((?:- [^\r\n]*(?:\r?\n|$))+)$/.exec(text)
  if (!match) return { body: text, options: [] }

  const options = match[1]
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.slice(2))
  if (!options.length || options.some((option) => !option.trim())) return { body: text, options: [] }

  return {
    body: text.slice(0, match.index).replace(/(?:\r?\n)+$/, ''),
    options,
  }
}

/** The fetched conversation plus live events it doesn't have yet (by turn and side). */
export function mergeConversation(messages: BrainstormMessage[], events: RunEvent[]): BrainstormMessage[] {
  const seen = new Set(messages.map((m) => `${m.turn}:${m.from}`))
  const extra: BrainstormMessage[] = []
  for (const e of events) {
    if (!isChatEvent(e)) continue
    const from = e.type === 'person_message' ? 'person' : 'agent'
    const k = `${e.turn}:${from}`
    if (seen.has(k)) continue
    seen.add(k)
    extra.push({ turn: e.turn, from, by: e.by ?? null, text: e.text, at: e.ts })
  }
  return [...messages, ...extra]
}

function statusLine(status: BrainstormStatus | undefined): string {
  const run = status?.active_run
  if (!run) return status?.summary.exists ? 'No brainstorm running' : 'No brainstorm yet'
  const turn = status?.turn != null ? `Turn ${status.turn}` : 'Turn —'
  if (run.status === 'paused') return `${turn} · waiting for your message`
  if (isRunning(run.status)) return `${turn} · the agent is replying…`
  if (run.status === 'failed') return `${turn} · the last turn failed: send a message to retry it`
  return `${turn} · ${run.status}`
}

/**
 * The conversation with the brainstorm agent and the design summary (step 1 of a new project, and
 * Brainstorm again). `thenClarity`: a brainstorm started here starts Clarity once approved.
 * `fill`: take the height it is given (the conversation scrolls) instead of a fixed one.
 */
export function BrainstormPanel({
  repo,
  thenClarity = false,
  fill = false,
  className,
}: {
  repo: string
  thenClarity?: boolean
  fill?: boolean
  className?: string
}) {
  const { can, me } = useCan()
  const status = useBrainstorm(repo)
  const messages = useBrainstormMessages(repo)
  const start = useStartBrainstorm(repo)
  const send = useSendBrainstormMessage(repo)
  const abort = useAbortRun()
  const reset = useResetBrainstorm(repo)
  const run = status.data?.active_run ?? null
  const runDetail = useRun(run?.id)
  const live = useRunEvents(run?.id)
  const qc = useQueryClient()
  const { conn } = useConn()
  const [draft, setDraft] = useState('')
  const [sources, setSources] = useState<string[]>([])
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  /** Uploaded files (their project paths) that go with the next message. */
  const [attached, setAttached] = useState<string[]>([])
  const upload = useUploadDocuments(repo)
  const fileInput = useRef<HTMLInputElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)

  // A finished turn (reply, pause, end) changes the status and the stored conversation.
  const settled = live.events.filter((e) => e.type === 'agent_reply' || e.type === 'run_paused' || e.type === 'run_finished').length
  useEffect(() => {
    if (!settled || !conn) return
    void qc.invalidateQueries({ queryKey: qk.brainstorm(conn.serverId, repo) })
    void qc.invalidateQueries({ queryKey: qk.clarity(conn.serverId, repo) })
    void qc.invalidateQueries({ queryKey: qk.documents(conn.serverId, repo) }) // the agent may have written some
  }, [settled, conn, qc, repo])

  const conversation = useMemo(() => mergeConversation(messages.data ?? [], live.events), [messages.data, live.events])
  // Keep the newest message in view (scroll the conversation, not the page).
  useEffect(() => {
    const el = viewportRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conversation.length])

  const work = can('work', repo)
  const approve = can('approve', repo)
  const by = me?.name ?? ''
  const mode: 'start' | 'send' | 'busy' =
    !run || isTerminalRunStatus(run.status) ? 'start' : run.status === 'paused' ? 'send' : run.status === 'failed' ? 'start' : 'busy'
  const pending = start.isPending || send.isPending || upload.isPending
  const resetPending = resetting || abort.isPending || reset.isPending
  const hasBrainstorm = !!run || !!status.data?.summary.exists || conversation.length > 0

  const confirmReset = async () => {
    if (resetPending) return
    setResetting(true)
    try {
      const currentRunStatus = runDetail.data?.status ?? run?.status
      if (run && !isTerminalRunStatus(currentRunStatus)) {
        await abort.mutateAsync({ runId: run.id })
        let current = await runDetail.refetch()
        while (!isTerminalRunStatus(current.data?.status)) {
          if (current.isError) throw current.error
          await new Promise((resolve) => window.setTimeout(resolve, LIVE_INTERVAL))
          current = await runDetail.refetch()
        }
      }
      await reset.mutateAsync({ then_clarity: thenClarity })
      setDraft('')
      setSources([])
      setAttached([])
      setResetOpen(false)
    } catch {
      // Mutation errors are reported by the shared query client; leave the conversation and dialog intact.
    } finally {
      setResetting(false)
    }
  }

  const attach = (list: FileList | null) => {
    const files = Array.from(list ?? [])
    if (!files.length) return
    upload.mutate(files, {
      onSuccess: (r) => setAttached((prev) => [...prev, ...r.documents.map((d) => d.path).filter((p) => !prev.includes(p))]),
    })
  }
  const sent = () => {
    setDraft('')
    setAttached([])
    live.reconnect()
  }

  const submit = (text = draft) => {
    const message = text.trim()
    if (!work.allowed || pending) return
    if (mode === 'send') {
      if (!message && !attached.length) return
      send.mutate({ message: withAttachments(message, attached), by }, { onSuccess: sent })
    } else if (mode === 'start') {
      const from = [...sources, ...attached.filter((p) => !sources.includes(p))]
      start.mutate(
        {
          message: (attached.length ? withAttachments(message, attached) : message) || undefined,
          sources: from.length ? from : undefined,
          by: by || undefined,
          ...(thenClarity ? { then_clarity: true } : {}),
        },
        { onSuccess: sent },
      )
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const summary = status.data?.summary
  const canApproveNow = mode === 'send' && !!summary?.exists && summary.status !== 'approved'
  const approveReason = !approve.allowed
    ? approve.reason
    : !summary?.exists
      ? 'The agent hasn’t written a design summary yet'
      : summary.status === 'approved' && !summary.revising
        ? 'The design summary is approved'
        : mode !== 'send'
          ? 'Wait for the agent’s reply'
          : undefined

  return (
    <Panel
      title="Brainstorm"
      aria-label="Brainstorm"
      className={cn('flex flex-col', fill ? 'min-h-[480px] desk:min-h-0' : 'min-h-[560px]', className)}
      bodyClassName="flex min-h-0 flex-1 flex-col gap-3 p-0"
      actions={
        <span className="flex items-center gap-2">
          {run ? <StatusBadge status={run.status} /> : <Badge variant="neutral">Not started</Badge>}
          {hasBrainstorm && (
            <Button
              variant="tertiary"
              size="sm"
              disabled={!work.allowed || resetPending}
              onClick={() => setResetOpen(true)}
            >
              Reset brainstorm
            </Button>
          )}
        </span>
      }
    >
      <p className="border-b border-line px-4 py-2 font-mono text-xs text-muted" aria-live="polite">
        {statusLine(status.data)}
      </p>

      <ScrollArea className={cn('flex-1 px-4', fill ? 'min-h-[200px] desk:min-h-0' : 'h-[340px]')} viewportRef={viewportRef}>
        <ol aria-label="Conversation" className="flex flex-col gap-3 py-2">
          {messages.isPending && (
            <li>
              <Skeleton className="h-16 w-3/4" />
            </li>
          )}
          {!messages.isPending && conversation.length === 0 && (
            <li className="py-8 text-center text-sm text-muted">
              Describe what you want to build. The architect agent asks questions and writes a design summary for Clarity.
            </li>
          )}
          {conversation.map((m, i) => (
            <MessageBubble key={`${m.turn}-${m.from}-${i}`} message={m} onSelectOption={setDraft} />
          ))}
          {isRunning(run?.status) && (
            <li className="flex items-center gap-2 font-mono text-xs text-muted" aria-live="polite">
              <Spinner />
              ARCHITECT AGENT is typing…
            </li>
          )}
        </ol>
      </ScrollArea>

      <div className="flex flex-col gap-3 border-t border-line p-4">
        {mode === 'start' && (
          <Field label="Brainstorm sources (optional)" hint="Paths in the repo the agent should read, e.g. docs/brief.md">
            <ChipInput value={sources} onChange={setSources} placeholder="docs/…" noun="source" disabled={!work.allowed} />
          </Field>
        )}
        <Field label={mode === 'start' ? 'Opening message' : 'Message'}>
          <Textarea
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={!work.allowed || mode === 'busy'}
            placeholder={mode === 'busy' ? 'The agent is replying…' : 'Enter sends, Shift+Enter adds a line'}
          />
        </Field>
        {(attached.length > 0 || upload.isPending) && (
          <ul aria-label="Attached files" className="flex flex-wrap gap-1.5">
            {attached.map((p) => (
              <li key={p}>
                <Badge variant="outline" className="gap-1 pr-1 font-normal">
                  {p.split('/').pop()}
                  <button
                    type="button"
                    aria-label={`Remove ${p}`}
                    onClick={() => setAttached((prev) => prev.filter((x) => x !== p))}
                    className="inline-flex size-4 items-center justify-center rounded-sm text-muted hover:text-ink"
                  >
                    <Cross2Icon aria-hidden className="size-3" />
                  </button>
                </Badge>
              </li>
            ))}
            {upload.isPending && <li className="font-mono text-xs text-muted">Uploading…</li>}
          </ul>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ATTACH_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-hidden
            data-testid="attach-input"
            onChange={(e) => {
              attach(e.target.files)
              e.target.value = '' // the same file can be picked again
            }}
          />
          <Tip content={work.allowed ? 'Attach files: saved in the project for the agent to read' : work.reason}>
            <IconButton
              aria-label="Attach files"
              size="sm"
              disabled={!work.allowed || mode === 'busy' || upload.isPending}
              onClick={() => fileInput.current?.click()}
            >
              <FilePlusIcon />
            </IconButton>
          </Tip>
          <Tip content={approveReason}>
            <Button
              variant="tertiary"
              size="sm"
              disabled={!approve.allowed || !canApproveNow || pending}
              onClick={() => submit(APPROVE_MESSAGE)}
            >
              <CheckCircledIcon /> Approve design summary
            </Button>
          </Tip>
          </span>
          <Tip content={work.allowed ? undefined : work.reason}>
            {mode === 'start' ? (
              <Button variant="primary" size="sm" loading={start.isPending} disabled={!work.allowed} onClick={() => submit()}>
                {run?.status === 'failed' ? 'Retry the turn' : 'Start Brainstorming'}
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                loading={send.isPending}
                disabled={!work.allowed || mode === 'busy' || (!draft.trim() && !attached.length)}
                onClick={() => submit()}
              >
                <PaperPlaneIcon /> Send
              </Button>
            )}
          </Tip>
        </div>
      </div>

      <DesignSummaryCard status={status.data} />
      <Dialog
        open={resetOpen}
        onOpenChange={(open) => {
          if (!resetPending) setResetOpen(open)
        }}
      >
        <DialogContent
          size="sm"
          title="Reset this brainstorm?"
          description="The active brainstorm will stop, and its history will remain available. Reset clears the current conversation and removes only the unapproved working design-summary draft. Approved design summaries, the published foundation, and other project files are preserved."
          showClose={!resetPending}
        >
          <DialogFooter>
            <DialogClose asChild>
              <Button variant="secondary" disabled={resetPending}>
                Cancel
              </Button>
            </DialogClose>
            <Button variant="danger" disabled={resetPending} loading={resetPending} onClick={() => void confirmReset()}>
              Reset brainstorm now
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Panel>
  )
}

function MessageBubble({
  message,
  onSelectOption,
}: {
  message: BrainstormMessage
  onSelectOption: (option: string) => void
}) {
  if (message.from === 'compose') {
    return (
      <li className="rounded-sm border border-dashed border-line-strong px-3 py-2 font-mono text-xs text-muted">
        <span className="font-semibold text-ink">COMPOSE</span> · {message.text}
      </li>
    )
  }
  const mine = message.from === 'person'
  const { body, options } = message.from === 'agent' ? parseBrainstormOptions(message.text) : { body: message.text, options: [] }
  return (
    <li className={cn('flex flex-col gap-1', mine ? 'items-end' : 'items-start')}>
      <span className="font-mono text-caption font-semibold tracking-wider text-muted uppercase">
        {mine ? 'YOU' : 'ARCHITECT AGENT'}
        {mine && message.by ? ` · ${message.by}` : ''} · turn {message.turn}
      </span>
      <p
        className={cn(
          'max-w-[85%] rounded-sm px-3 py-2 text-sm whitespace-pre-wrap',
          mine ? 'bg-ink text-inverse' : 'border border-line bg-paper text-ink',
        )}
      >
        {body}
      </p>
      {options.length > 0 && (
        <div role="group" aria-label="Suggested responses" className="flex max-w-[85%] flex-wrap gap-2">
          {options.map((option, index) => (
            <Button key={`${index}-${option}`} variant="secondary" size="sm" onClick={() => onSelectOption(option)}>
              {option}
            </Button>
          ))}
        </div>
      )}
    </li>
  )
}

function DesignSummaryCard({ status }: { status: BrainstormStatus | undefined }) {
  const s = status?.summary
  return (
    <section aria-label="Design summary" className="flex flex-col gap-1.5 border-t border-line bg-paper px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-mono text-xs font-semibold tracking-wider uppercase">Design summary</h3>
        {!s?.exists ? (
          <Badge variant="neutral">None yet</Badge>
        ) : (
          <span className="flex items-center gap-2">
            <Badge variant={s.status === 'approved' && s.recorded ? 'positive' : 'attention'}>
              {s.status === 'approved' && s.recorded ? 'Approved' : 'Draft'}
            </Badge>
            {s.revision != null && <span className="font-mono text-xs text-muted">rev {s.revision}</span>}
            {s.revising && <Badge variant="info">Revising</Badge>}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {s?.exists && s.approved_by && (
          <p className="font-mono text-xs text-muted">Approved by {s.approved_by}</p>
        )}
        <ul aria-label="Design summary items" className="flex flex-wrap gap-1">
          {ITEM_LETTERS.map((l) => (
            <li key={l.key}>
              <Tip content={l.tip}>
                <span
                  tabIndex={0}
                  aria-label={`${l.name}: ${s?.items?.[l.key] ?? 0}`}
                  className="inline-flex items-center gap-1 rounded-sm border border-line bg-card px-1.5 py-0.5 font-mono text-xs"
                >
                  <span className="font-bold">{l.key}</span>
                  <span className="tabular-nums text-muted">{s?.items?.[l.key] ?? 0}</span>
                </span>
              </Tip>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
