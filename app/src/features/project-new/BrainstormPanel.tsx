import { CheckCircledIcon, PaperPlaneIcon } from '@radix-ui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { useCan } from '@/api/access'
import {
  qk,
  LIVE_INTERVAL,
  useAbortRun,
  useAnswerClarity,
  useBrainstorm,
  useBrainstormMessages,
  useClarity,
  useConn,
  useResetBrainstorm,
  useRun,
  useSendBrainstormMessage,
  useStartBrainstorm,
  useStartClarity,
  useUploadDocuments,
} from '@/api/queries'
import { useRunEvents } from '@/api/sse'
import type { BrainstormMessage, BrainstormStatus, ClarityQuestion, RunBrief, RunEvent } from '@/api/types'
import { cn } from '@/lib/cn'
import { MarkdownContent } from '@/ui/MarkdownContent'
import {
  Badge,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  Field,
  Panel,
  ScrollArea,
  Skeleton,
  Spinner,
  StatusBadge,
  Textarea,
  Tip,
} from '@/ui'
import { AttachmentPicker } from './AttachmentPicker'
import { assessAttachments } from './attachments'
import { ClarityQuestionGroup } from './ClarityQuestionGroup'
import { ITEM_LETTERS, isRunning } from './clarity'

export const APPROVE_MESSAGE = 'I approve the design summary.'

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

/** How long to keep looking for the Fidelity run the server starts after an approval. */
const HANDOFF_WAIT_MS = 30_000
const HANDOFF_POLL_MS = 1_000

function statusLine(
  status: BrainstormStatus | undefined,
  clarityRun: RunBrief | null = null,
  awaitingHandoff = false,
): string {
  const brainstormRun = status?.active_run
  const run =
    brainstormRun && !isTerminalRunStatus(brainstormRun.status)
      ? brainstormRun
      : clarityRun ?? brainstormRun
  if (!run) {
    if (awaitingHandoff) return 'Design summary approved · starting Fidelity Review…'
    if (status?.cleared) return 'Brainstorm reset · send an opening message to start'
    return status?.summary.exists ? 'No brainstorm running' : 'No brainstorm yet'
  }
  const turn = run === brainstormRun && status?.turn != null ? `Turn ${status.turn} · ` : ''
  if (run.status === 'paused') return `${turn}Your input is needed`
  if (isRunning(run.status)) return `${turn}Waiting for agent…`
  if (run.status === 'failed') return `${turn}the last turn failed: send a message to retry it`
  return `${turn}${run.status}`
}

/**
 * The conversation with the brainstorm agent and design summary (project setup and Brainstorm
 * again). New brainstorms automatically start Clarity after summary approval. `fill`: take the
 * height it is given (the conversation scrolls) instead of a fixed one.
 */
export function BrainstormPanel({
  repo,
  fill = false,
  className,
}: {
  repo: string
  fill?: boolean
  className?: string
}) {
  const { can, me } = useCan()
  const status = useBrainstorm(repo)
  const messages = useBrainstormMessages(repo)
  const clarity = useClarity(repo)
  const start = useStartBrainstorm(repo)
  const send = useSendBrainstormMessage(repo)
  const startClarity = useStartClarity(repo)
  const answerClarity = useAnswerClarity(repo)
  const abort = useAbortRun()
  const reset = useResetBrainstorm(repo)
  const run = status.data?.active_run ?? null
  const runDetail = useRun(run?.id)
  const live = useRunEvents(run?.id)
  const qc = useQueryClient()
  const { conn } = useConn()
  const [draft, setDraft] = useState('')
  const [attachmentFiles, setAttachmentFiles] = useState<File[]>([])
  const [uploadedPaths, setUploadedPaths] = useState<Array<string | undefined>>([])
  const [resetOpen, setResetOpen] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [selectedQuestion, setSelectedQuestion] = useState<ClarityQuestion | null>(null)
  const uploadedPathsRef = useRef<Array<string | undefined>>([])
  const upload = useUploadDocuments(repo)
  const viewportRef = useRef<HTMLDivElement>(null)
  const attachmentAssessment = useMemo(() => assessAttachments(attachmentFiles), [attachmentFiles])
  const selectFreeTextQuestion = useCallback((question: ClarityQuestion | null) => {
    setSelectedQuestion(question)
  }, [])

  // A finished turn (reply, pause, end) changes the status and the stored conversation.
  const settled = live.events.filter((e) => e.type === 'agent_reply' || e.type === 'run_paused' || e.type === 'run_finished').length
  useEffect(() => {
    if (!settled || !conn) return
    void qc.invalidateQueries({ queryKey: qk.brainstorm(conn.serverId, repo) })
    void qc.invalidateQueries({ queryKey: qk.clarity(conn.serverId, repo) })
    void qc.invalidateQueries({ queryKey: qk.documents(conn.serverId, repo) }) // the agent may have written some
  }, [settled, conn, qc, repo])

  // The server starts Fidelity Review only after the approved brainstorm's run has returned,
  // so the refetch on run_finished can come too early. Remember that this brainstorm hands
  // off, then keep looking until the Fidelity run (or its refusal) shows up.
  const handsOff = !!status.data?.then_clarity
  const handsOffRef = useRef(false)
  if (handsOff) handsOffRef.current = true
  const [handoffSince, setHandoffSince] = useState<number | null>(null)
  const finished = live.events.some((e) => e.type === 'run_finished')
  useEffect(() => {
    if (finished && handsOffRef.current) {
      handsOffRef.current = false
      setHandoffSince(Date.now())
    }
  }, [finished])
  const clarityStarted = !!clarity.data?.active_run && !isTerminalRunStatus(clarity.data.active_run.status)
  const handoffRefused = status.data?.automatic_handoff?.status === 'failed'
  const brainstormActive = !!run && !isTerminalRunStatus(run.status)
  const awaitingHandoff = handoffSince != null && !clarityStarted && !handoffRefused && !brainstormActive
  useEffect(() => {
    if (handoffSince == null) return
    if (!awaitingHandoff || Date.now() - handoffSince > HANDOFF_WAIT_MS) {
      setHandoffSince(null)
      return
    }
    if (!conn) return
    const timer = window.setTimeout(() => {
      void qc.invalidateQueries({ queryKey: qk.clarity(conn.serverId, repo) })
      void qc.invalidateQueries({ queryKey: qk.brainstorm(conn.serverId, repo) })
    }, HANDOFF_POLL_MS)
    return () => window.clearTimeout(timer)
  }, [handoffSince, awaitingHandoff, conn, qc, repo, clarity.dataUpdatedAt, status.dataUpdatedAt])

  const conversation = useMemo(() => mergeConversation(messages.data ?? [], live.events), [messages.data, live.events])
  // reset and nothing started since: an empty slate, whatever the approved summary says
  const cleared = !run && !!status.data?.cleared
  // a completed brainstorm is no longer the active run (status.active_run is null then)
  const brainstormComplete =
    !cleared &&
    (!run || (run.workflow_id === 'brainstorm' && run.status === 'completed')) &&
    status.data?.summary.status === 'approved' &&
    !status.data.summary.revising
  const visibleConversation = brainstormComplete ? [] : conversation
  // Keep the newest message in view (scroll the conversation, not the page).
  useEffect(() => {
    const el = viewportRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [visibleConversation.length])

  const work = can('work', repo)
  const approve = can('approve', repo)
  const by = me?.name ?? ''
  const clarityRun = clarity.data?.active_run ?? null
  const clarityWorking = isRunning(clarityRun?.status)
  const activeAgentWork = isRunning(run?.status) || clarityWorking
  const stoppableRun = [run, clarityRun].find(
    (candidate) => candidate && (isRunning(candidate.status) || candidate.status === 'paused'),
  )
  const clarityConversation =
    (clarityRun?.workflow_id === 'clarity' && !isTerminalRunStatus(clarityRun.status)) ||
    (!run && (clarity.data?.questions.pending ?? 0) > 0)
  const mode: 'start' | 'send' | 'busy' =
    !run || isTerminalRunStatus(run.status) ? 'start' : run.status === 'paused' ? 'send' : run.status === 'failed' ? 'start' : 'busy'
  const pending = start.isPending || send.isPending || upload.isPending || answerClarity.isPending
  const attachmentsValid = attachmentFiles.length === 0 || attachmentAssessment.canUpload
  const resetPending = resetting || abort.isPending || reset.isPending
  const hasBrainstorm = !!run || !!status.data?.summary.exists || conversation.length > 0
  const composerBusy = mode === 'busy' || (clarityConversation && clarityWorking)
  const selectedQuestionIsEligible = !!selectedQuestion?.free_text && selectedQuestion.answer == null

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
      // the reset only clears the slate: the next brainstorm starts when the person sends
      // an opening message (Start Brainstorming), never on its own
      await reset.mutateAsync({ then_clarity: true })
      if (conn) {
        const messagesKey = qk.brainstormMessages(conn.serverId, repo)
        await qc.cancelQueries({ queryKey: messagesKey })
        qc.setQueryData<BrainstormMessage[]>(messagesKey, [])
      }
      setHandoffSince(null)
      setDraft('')
      setAttachmentFiles([])
      setUploadedPaths([])
      uploadedPathsRef.current = []
      setResetOpen(false)
    } catch {
      // Mutation errors are reported by the shared query client; leave the conversation and dialog intact.
    } finally {
      setResetting(false)
    }
  }

  const sent = () => {
    setDraft('')
    setAttachmentFiles([])
    setUploadedPaths([])
    uploadedPathsRef.current = []
    live.reconnect()
  }

  const changeAttachmentFiles = (files: File[]) => {
    const paths = files.map((file) => {
      const previousIndex = attachmentFiles.indexOf(file)
      return previousIndex < 0 ? undefined : uploadedPathsRef.current[previousIndex]
    })
    uploadedPathsRef.current = paths
    setUploadedPaths(paths)
    setAttachmentFiles(files)
  }

  const submit = async (text = draft) => {
    const message = text.trim()
    if (!work.allowed || pending || composerBusy) return
    if (clarityConversation) {
      if (!selectedQuestion || !selectedQuestionIsEligible || !message) return
      try {
        await answerClarity.mutateAsync({
          answers: { [selectedQuestion.id]: message },
          by,
          resume: true,
        })
        setDraft('')
      } catch {
        // Keep the draft so the selected question can be answered again.
      }
      return
    }
    if (attachmentFiles.length && !attachmentAssessment.canUpload) return
    if (mode === 'send' && !message && !attachmentFiles.length && !uploadedPathsRef.current.length) return

    try {
      let paths = uploadedPathsRef.current
      const filesToUpload = attachmentFiles.filter((_, index) => !paths[index])
      if (filesToUpload.length) {
        const result = await upload.mutateAsync(filesToUpload)
        let nextDocument = 0
        paths = attachmentFiles.map((_, index) => paths[index] ?? result.documents[nextDocument++].path)
        uploadedPathsRef.current = paths
        setUploadedPaths(paths)
      }
      const attachedMessage = paths.length
        ? withAttachments(message, paths.filter((path): path is string => path !== undefined))
        : message

      if (mode === 'send') {
        await send.mutateAsync({ message: attachedMessage, by })
        sent()
      } else if (mode === 'start') {
        await start.mutateAsync({
          message: attachedMessage || undefined,
          by: by || undefined,
          then_clarity: true,
        })
        sent()
      }
    } catch {
      // Keep the draft and selection so a failed submission can be retried.
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }

  const summary = status.data?.summary
  const canApproveNow =
    mode === 'send' &&
    !!summary?.exists &&
    (summary.status !== 'approved' || summary.revising)
  const approveReason = !approve.allowed
    ? approve.reason
    : !summary?.exists
      ? 'The agent hasn’t written a design summary yet'
      : summary.status === 'approved' && !summary.revising
        ? 'The design summary is approved'
        : mode !== 'send'
          ? 'Wait for the agent’s reply'
          : undefined
  const automaticHandoff = status.data?.automatic_handoff
  const composerActions = (
    <>
      {canApproveNow && (
        <Tip content={approveReason}>
          <Button
            variant="tertiary"
            size="sm"
            disabled={!approve.allowed || pending}
            onClick={() => submit(APPROVE_MESSAGE)}
          >
            <CheckCircledIcon /> Approve design summary
          </Button>
        </Tip>
      )}
      <Tip content={work.allowed ? undefined : work.reason}>
        {clarityConversation ? (
          <Button
            variant="primary"
            size="sm"
            loading={answerClarity.isPending}
            disabled={
              !work.allowed ||
              composerBusy ||
              !selectedQuestionIsEligible ||
              !draft.trim()
            }
            onClick={() => void submit()}
          >
            <PaperPlaneIcon /> Send
          </Button>
        ) : mode === 'start' ? (
          <Button
            variant="primary"
            size="sm"
            loading={pending}
            disabled={!work.allowed || !attachmentsValid}
            onClick={() => void submit()}
          >
            {run?.status === 'failed' ? 'Retry the turn' : 'Start Brainstorming'}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            loading={pending}
            disabled={
              !work.allowed ||
              mode === 'busy' ||
              !attachmentsValid ||
              (!draft.trim() && !attachmentFiles.length && !uploadedPaths.length)
            }
            onClick={() => void submit()}
          >
            <PaperPlaneIcon /> Send
          </Button>
        )}
      </Tip>
    </>
  )

  return (
    <Panel
      title="Brainstorm"
      aria-label="Brainstorm"
      className={cn('flex flex-col', fill ? 'min-h-[480px] xl:flex-1' : 'min-h-[560px]', className)}
      bodyClassName="flex min-h-0 flex-1 flex-col gap-3 p-0"
      actions={
        <span className="flex items-center gap-2">
          {run ? <StatusBadge status={run.status} /> : <Badge variant="neutral">Not started</Badge>}
          {stoppableRun && (
            <Button
              variant="tertiary"
              size="sm"
              disabled={!work.allowed || abort.isPending}
              loading={abort.isPending}
              onClick={() =>
                abort.mutate(
                  { runId: stoppableRun.id },
                  {
                    onSuccess: () => {
                      if (conn) void qc.invalidateQueries({ queryKey: qk.brainstorm(conn.serverId, repo) })
                      if (conn) void qc.invalidateQueries({ queryKey: qk.clarity(conn.serverId, repo) })
                    },
                  },
                )
              }
            >
              Stop
            </Button>
          )}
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
        {statusLine(status.data, clarityRun, awaitingHandoff)}
      </p>

      <ScrollArea className={cn('flex-1 px-4', fill ? 'min-h-[200px] desk:min-h-0' : 'h-[340px]')} viewportRef={viewportRef}>
        <ol aria-label="Conversation" className="flex flex-col gap-3 py-2">
          {messages.isPending && (
            <li>
              <Skeleton className="h-16 w-3/4" />
            </li>
          )}
          {!messages.isPending && visibleConversation.length === 0 && (
            <li className="py-8 text-center text-sm text-muted">
              {brainstormComplete
                ? 'Brainstorm complete. Past conversation is available in Run history.'
                : 'Describe what you want to build. The architect agent asks questions and writes a design summary for Fidelity.'}
            </li>
          )}
          {visibleConversation.map((m, i) => (
            <MessageBubble key={`${m.turn}-${m.from}-${i}`} message={m} onSelectOption={setDraft} />
          ))}
          {automaticHandoff?.status === 'failed' && (
            <li
              role="alert"
              className="flex flex-col items-start gap-2 rounded-sm border border-critical bg-paper p-3 text-sm text-critical-ink"
            >
              <p>Automatic Fidelity start failed: {automaticHandoff.reason}</p>
              <Button
                size="sm"
                variant="secondary"
                loading={startClarity.isPending}
                disabled={
                  !work.allowed ||
                  startClarity.isPending ||
                  (!!clarityRun && !isTerminalRunStatus(clarityRun.status))
                }
                onClick={() => startClarity.mutate({ mode: automaticHandoff.mode })}
              >
                Retry automatic Fidelity handoff
              </Button>
            </li>
          )}
          <li className="contents">
            <ClarityQuestionGroup
              repo={repo}
              onSelectFreeTextQuestion={selectFreeTextQuestion}
              showAnswered={!cleared}
            />
          </li>
          {(activeAgentWork || awaitingHandoff) && (
            <li className="flex items-center gap-2 font-mono text-xs text-muted" aria-live="polite">
              <Spinner />
              Waiting for agent…
            </li>
          )}
        </ol>
      </ScrollArea>

      <div className="flex flex-col gap-3 border-t border-line p-4">
        <Field
          label={
            clarityConversation
              ? 'Answer to selected Fidelity question'
              : mode === 'start'
                ? 'Opening message'
                : 'Message'
          }
        >
          <Textarea
            rows={3}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={
              !work.allowed ||
              composerBusy ||
              pending ||
              (clarityConversation && !selectedQuestionIsEligible)
            }
            placeholder={
              composerBusy
                ? 'The agent is replying…'
                : clarityConversation && !selectedQuestionIsEligible
                  ? 'Select a free-text question to answer in chat'
                  : 'Enter sends, Shift+Enter adds a line'
            }
          />
        </Field>
        {clarityConversation ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {composerActions}
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0 sm:flex-1">
                <AttachmentPicker
                  files={attachmentFiles}
                  onChange={changeAttachmentFiles}
                  disabled={!work.allowed || mode === 'busy' || pending}
                  storedPaths={uploadedPaths}
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {composerActions}
              </div>
            </div>
            {uploadedPaths.length > 0 && (
              <p className="font-mono text-xs text-muted" aria-live="polite">
                Uploaded attachments will be reused if this message needs to be retried.
              </p>
            )}
          </>
        )}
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
      <MarkdownContent
        text={body}
        className={cn(
          'max-w-[85%] rounded-sm px-3 py-2',
          mine ? 'bg-ink text-inverse' : 'border border-line bg-paper text-ink',
        )}
      />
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
