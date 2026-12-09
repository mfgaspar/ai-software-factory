import { ArrowDownIcon } from '@radix-ui/react-icons'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useCan } from '@/api/access'
import { useActiveGrill, useChangeGrillPreset, useGrillEvents, useGrillPresets, useSendGrillMessage } from './api'
import { GrillComposer } from './GrillComposer'
import {
  GrillDocuments,
  type GrillGuidance,
} from './GrillDocuments'
import type {
  GrillCoverageMode,
  GrillEvent,
  GrillPreset,
  GrillSendBody,
  GrillSessionView,
} from '@/api/types'
import { errorMessage } from '@/api/client'
import { Breadcrumb } from '@/shell/Breadcrumb'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import { GrillSplitPane } from './GrillSplitPane'
import { GrillQuestionCard, parseGrillMessage } from './GrillQuestions'
import {
  Badge,
  Button,
  Field,
  Panel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  RadioGroup,
  RadioGroupItem,
  Skeleton,
  ErrorNote,
} from '@/ui'
import { MarkdownContent } from '@/ui/MarkdownContent'

export default function GrillScreen() {
  const repo = useParams().repo ?? ''
  const mobile = useIsMobile()
  const { can } = useCan()
  const work = can('work', repo)
  const active = useActiveGrill(repo)
  const presets = useGrillPresets(repo)
  const changePreset = useChangeGrillPreset(repo)
  const sendMessageMutation = useSendGrillMessage(repo)
  const [createdView, setCreatedView] = useState<GrillSessionView | null>(null)
  const [newSession, setNewSession] = useState(false)
  const [preset, setPreset] = useState<GrillPreset>('shipped-defaults')
  const [customSelection, setCustomSelection] = useState<boolean | null>(null)
  const [customPaths, setCustomPaths] = useState<string[] | null>(null)
  const [guidanceDraft, setGuidanceDraft] = useState<string[] | null>(null)
  const [guidanceOpen, setGuidanceOpen] = useState(false)
  const [mobileDocumentsOpen, setMobileDocumentsOpen] = useState(false)
  const [coverageMode, setCoverageMode] = useState<GrillCoverageMode>('optional')
  const [startPending, setStartPending] = useState(false)
  const [presetError, setPresetError] = useState<string | null>(null)
  const [guidanceError, setGuidanceError] = useState<string | null>(null)
  const [optimisticMessages, setOptimisticMessages] = useState<OptimisticMessage[]>([])
  const [conversationAtLatest, setConversationAtLatest] = useState(true)
  const followingLatest = useRef(true)
  const [unreadAgentMessages, setUnreadAgentMessages] = useState(false)
  const conversationLog = useRef<HTMLDivElement>(null)
  const seenAgentMessages = useRef<{
    sessionId: string | null
    baselineSeq: number
    seqs: Set<number>
  }>({
    sessionId: null,
    baselineSeq: 0,
    seqs: new Set(),
  })
  const activeView = active.data
  useEffect(() => {
    if (createdView?.session && activeView?.session?.id === createdView.session.id) {
      setCreatedView(null)
    }
  }, [activeView, createdView])

  const view = createdView ?? (newSession ? null : activeView)
  const session = view?.session ?? null
  const activeMessageScope = JSON.stringify([repo, session?.id ?? null])
  const selectedCoverageMode = session?.coverage_mode ?? coverageMode
  const selectedCoverageLabel = selectedCoverageMode === 'mandatory' ? 'Mandatory' : 'Optional'
  const eventStream = useGrillEvents(repo, session?.id ?? null)
  const events = useMemo(() => {
    const bySeq = new Map<number, GrillEvent>()
    for (const event of [...(view?.events ?? []), ...eventStream.events]) bySeq.set(event.seq, event)
    return [...bySeq.values()].sort((a, b) => a.seq - b.seq)
  }, [eventStream.events, view?.events])
  const displayEvents = useMemo(() => mergeActivityEvents(events), [events])
  const turns = view?.turns ?? []
  const selectedPreset = session?.preset ?? preset
  const selectedPresetDetails = presets.data?.find((item) => item.id === selectedPreset)
  const customActive =
    customSelection ?? (session?.custom_document_paths !== null && session?.custom_document_paths !== undefined)
  const appliedCustomPaths = customPaths ?? session?.custom_document_paths ?? null
  const catalogPaths = useMemo(
    () => presets.data?.find((item) => item.id === 'all')?.included_documents ?? [],
    [presets.data],
  )
  const selectedDocumentPaths = useMemo(
    () =>
      customActive
        ? appliedCustomPaths ?? selectedPresetDetails?.included_documents ?? []
        : selectedPresetDetails?.included_documents ?? [],
    [appliedCustomPaths, customActive, selectedPresetDetails?.included_documents],
  )
  const guidance = useMemo<GrillGuidance | null>(
    () =>
      guidanceOpen
        ? {
            presetLabel: customActive ? 'Custom' : selectedPresetDetails?.label ?? 'Document guidance',
            coverageMode: session?.coverage_mode ?? coverageMode,
            catalogPaths: catalogPaths.map((path) => `.fidelity/${path}`),
            selectedPaths: (customActive
              ? guidanceDraft ?? appliedCustomPaths ?? selectedPresetDetails?.included_documents ?? []
              : selectedDocumentPaths).map((path) =>
              path.startsWith('.fidelity/') ? path : `.fidelity/${path}`,
            ),
            editable: customActive && session?.status !== 'archived',
          }
        : null,
    [
      catalogPaths,
      coverageMode,
      customActive,
      guidanceOpen,
      guidanceDraft,
      appliedCustomPaths,
      selectedDocumentPaths,
      selectedPresetDetails?.included_documents,
      selectedPresetDetails?.label,
      session?.coverage_mode,
      session?.status,
    ],
  )
  const [requestedDocument, setRequestedDocument] = useState<string | null>(null)
  const openDocument = (path: string) => {
    setRequestedDocument(path)
    setGuidanceOpen(false)
  }
  const activeTurn = turns.find((turn) => turn.status === 'running' || turn.status === 'queued')
  const latestTurn = turns.reduce(
    (latest, turn) => !latest || turn.seq > latest.seq ? turn : latest,
    turns[0],
  )
  const latestConversationMessage = [...events].reverse().find((event) => event.kind === 'message')
  const latestMessageText = latestConversationMessage?.payload.text
  const latestAgentHasQuestion =
    latestConversationMessage?.payload.role === 'assistant' &&
    typeof latestMessageText === 'string' &&
    parseGrillMessage(latestMessageText).parts.some((part) => part.kind === 'question')
  const latestTurnSuppressesStatus =
    latestTurn?.status === 'failed' ||
    latestTurn?.status === 'stopped' ||
    latestTurn?.status === 'needs_reconciliation'
  const hasPendingEcho = optimisticMessages.some(
    (message) => message.scope === activeMessageScope && message.status === 'sending',
  )
  const conversationStatus =
    session?.status !== 'active' || latestTurnSuppressesStatus
      ? null
      : activeTurn || hasPendingEcho
        ? 'working'
        : latestAgentHasQuestion
          ? 'waiting'
          : latestTurn?.status === 'completed' &&
              latestConversationMessage?.payload.role === 'assistant'
            ? 'done'
            : null
  const conversationEntries = useMemo(
    () =>
      insertOptimisticMessages(
        groupActivityEvents(displayEvents),
        optimisticMessages.filter((message) => message.scope === activeMessageScope),
      ),
    [activeMessageScope, displayEvents, optimisticMessages],
  )
  const latestActivityGroup = conversationEntries.reduce<ConversationEntry | null>(
    (latest, entry) =>
      entry.kind === 'activity-group' &&
        (latest?.kind !== 'activity-group' || entry.group.latestSeq > latest.group.latestSeq)
        ? entry
        : latest,
    null,
  )
  const latestActivitySeq =
    latestActivityGroup?.kind === 'activity-group' ? latestActivityGroup.group.latestSeq : 0
  const latestAssistantMessage = [...conversationEntries].reverse().find(
    (entry) =>
      entry.kind === 'event' &&
      entry.event.kind === 'message' &&
      entry.event.payload.role === 'assistant',
  )
  const expandedActivityTurnId =
    latestActivityGroup?.kind === 'activity-group'
      ? latestAssistantMessage?.kind === 'event' &&
        latestAssistantMessage.event.seq > latestActivitySeq
        ? null
        : latestActivityGroup.group.turnId
      : activeTurn?.id ?? latestTurn?.id ?? null
  useLayoutEffect(() => {
    const log = conversationLog.current
    if (log) {
      if (followingLatest.current) log.scrollTop = log.scrollHeight
      const atLatest = log.scrollHeight - log.scrollTop - log.clientHeight <= 24
      setConversationAtLatest(atLatest)
    }
  }, [activeTurn?.status, conversationEntries, expandedActivityTurnId])
  useEffect(() => {
    const sessionId = session?.id ?? null
    if (seenAgentMessages.current.sessionId !== sessionId) {
      seenAgentMessages.current = {
        sessionId,
        baselineSeq: (view?.events ?? []).reduce((latest, event) => Math.max(latest, event.seq), 0),
        seqs: new Set(),
      }
      setUnreadAgentMessages(false)
      return
    }

    const tracker = seenAgentMessages.current
    let hasNewAgentMessage = false
    for (const event of events) {
      if (event.kind !== 'message' || event.payload.role !== 'assistant') continue
      if (event.seq > tracker.baselineSeq && !tracker.seqs.has(event.seq)) {
        tracker.seqs.add(event.seq)
        hasNewAgentMessage = true
      }
    }
    if (hasNewAgentMessage && !conversationAtLatest) setUnreadAgentMessages(true)
  }, [conversationAtLatest, events, session?.id, view?.events])
  useEffect(() => {
    if (conversationAtLatest) setUnreadAgentMessages(false)
  }, [conversationAtLatest])
  const questionAnswerDisabled =
    !work.allowed ||
    !session ||
    session.status !== 'active' ||
    !!activeTurn ||
    sendMessageMutation.isPending

  useEffect(() => {
    setOptimisticMessages((current) =>
      current.filter((message) => message.scope === activeMessageScope),
    )
  }, [activeMessageScope])

  useEffect(() => {
    setOptimisticMessages((current) => {
      const consumed = new Set<number>()
      return current.filter((message) => {
        const match = events.find(
          (event) => !consumed.has(event.seq) && matchesOptimisticMessage(message, event),
        )
        if (match) consumed.add(match.seq)
        return !match
      })
    })
  }, [events])

  const sendMessage = (payload: OptimisticMessage['payload'], retryId?: string) => {
    if (retryId) {
      setOptimisticMessages((current) =>
        current.map((message) =>
          message.id === retryId
            ? { ...message, status: 'sending', error: undefined }
            : message,
        ),
      )
    } else {
      const afterSeq = events.reduce((latest, event) => Math.max(latest, event.seq), 0)
      setOptimisticMessages((current) => [
        ...current,
        {
          id: payload.key,
          payload,
          afterSeq,
          scope: JSON.stringify([repo, payload.sessionId]),
          status: 'sending',
        },
      ])
    }

    void sendMessageMutation.mutateAsync(payload).then(
      (response) => {
        const turnId =
          response && typeof response === 'object' && 'id' in response &&
          typeof response.id === 'string'
            ? response.id
            : undefined
        if (turnId) {
          setOptimisticMessages((current) =>
            current.map((message) =>
              message.id === (retryId ?? payload.key) ? { ...message, turnId } : message,
            ),
          )
        }
      },
      (reason: unknown) => {
        setOptimisticMessages((current) =>
          current.map((message) =>
            message.id === (retryId ?? payload.key)
              ? { ...message, status: 'failed', error: errorMessage(reason) }
              : message,
          ),
        )
      },
    )
  }

  const onQuestionAnswer = async (question: string, answer: string) => {
    if (questionAnswerDisabled || !session) return
    sendMessage({
      sessionId: session.id,
      key: crypto.randomUUID(),
      text: `Question: ${question}\nAnswer: ${answer}`,
      attachments: [],
    })
  }

  const openGuidance = () => {
    setGuidanceError(null)
    if (guidanceDraft === null) {
      setGuidanceDraft(customActive
        ? [...(appliedCustomPaths ?? selectedDocumentPaths)]
        : [...selectedDocumentPaths])
    }
    setGuidanceOpen(true)
  }

  const onPresetChange = async (value: string) => {
    setPresetError(null)
    if (value === 'custom') {
      const currentPaths = customActive
        ? appliedCustomPaths ?? selectedPresetDetails?.included_documents ?? []
        : selectedPresetDetails?.included_documents ?? []
      setGuidanceError(null)
      setCustomSelection(true)
      setGuidanceDraft([...currentPaths])
      setGuidanceOpen(true)
      return
    }
    const next = value as GrillPreset
    if (!session) {
      setPreset(next)
      setCustomSelection(false)
      setCustomPaths(null)
      return
    }
    try {
      await changePreset.mutateAsync({ sessionId: session.id, preset: next })
      setPreset(next)
      setCustomSelection(false)
      setCustomPaths(null)
    } catch (reason) {
      setPresetError(errorMessage(reason))
    }
  }

  const applyGuidance = async () => {
    const paths = (guidanceDraft ?? []).map((path) => path.replace(/^\.fidelity\//, ''))
    setGuidanceError(null)
    try {
      if (session) {
        await changePreset.mutateAsync({
          sessionId: session.id,
          preset: selectedPreset,
          custom_document_paths: paths,
        })
      }
      setCustomSelection(true)
      setCustomPaths(paths)
    } catch (reason) {
      setGuidanceError(errorMessage(reason))
    }
  }

  return (
    <Page
      fill
      className={`flex min-w-0 flex-col ${mobile
        ? 'h-[calc(100dvh_-_var(--layout-header-height))] gap-3 overflow-y-auto'
        : 'gap-5'}`}
    >
      <header className={`flex flex-wrap items-start justify-between ${mobile ? 'gap-2' : 'gap-4'}`}>
        <div className="flex min-w-0 flex-col gap-1">
          <Breadcrumb repo={repo} trail={[{ label: 'Fidelity Foundation' }]} />
          <h1 className={`${mobile ? 'text-heading' : 'text-display'} font-semibold`}>Fidelity Foundation</h1>
          <p className={`${mobile ? 'text-xs' : 'text-sm'} max-w-3xl text-muted`}>
            Grill on the project with your configured coding agent. Relevant Foundation documents are drafted as decisions emerge.
          </p>
        </div>
        <details
          open={!mobile}
          className={mobile ? 'w-full rounded-sm border border-line bg-card px-3 py-2' : 'w-full max-w-sm'}
        >
          <summary className={`${mobile ? 'cursor-pointer font-mono text-xs font-semibold' : 'hidden'} focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink`}>
            Document guidance · {customActive ? 'Custom' : selectedPresetDetails?.label ?? 'Loading'} · {selectedCoverageLabel}
          </summary>
          <div className={mobile ? 'pt-3' : ''}>
            <div
              role="group"
              aria-label="Document guidance controls"
              className="flex flex-wrap items-end gap-2"
            >
              <div className="min-w-40 flex-1">
                <Field label="Document guidance">
                  <Select
                    value={customActive ? 'custom' : selectedPreset}
                    disabled={presets.isPending || changePreset.isPending || session?.status === 'archived'}
                    onValueChange={(value) => void onPresetChange(value)}
                  >
                    <SelectTrigger aria-label="Document guidance">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(presets.data ?? []).map((item) => (
                        <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>
                      ))}
                      <SelectItem value="custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Button
                size="md"
                variant="secondary"
                disabled={presets.isPending || !selectedPresetDetails}
                onClick={openGuidance}
              >
                Review documents
              </Button>
            </div>
            <div className="mt-3 border-t border-line pt-3">
              {session ? (
                <p className="text-xs text-muted">
                  Question coverage is {selectedCoverageLabel} (fixed for this session).
                </p>
              ) : (
                <Field label="Question coverage">
                  <RadioGroup
                    value={coverageMode}
                    orientation="horizontal"
                    disabled={startPending}
                    aria-label="Question coverage"
                    className="grid grid-cols-2 gap-1 rounded-control border border-line p-1"
                    onValueChange={(value) => {
                      if (value === 'optional' || value === 'mandatory') setCoverageMode(value)
                    }}
                  >
                    <RadioGroupItem
                      value="optional"
                      label="Optional"
                      variant="segmented"
                    />
                    <RadioGroupItem
                      value="mandatory"
                      label="Mandatory"
                      variant="segmented"
                    />
                  </RadioGroup>
                </Field>
              )}
            </div>
            {presets.isError && <p role="alert" className="mt-1 text-xs text-critical-ink">Couldn&apos;t load document guidance: {errorMessage(presets.error)}</p>}
            {presetError && <p role="alert" className="mt-1 text-xs text-critical-ink">{presetError}</p>}
          </div>
        </details>
      </header>

      {active.isError ? (
        <ErrorNote>
          Couldn&apos;t load Fidelity Foundation: {errorMessage(active.error)}
        </ErrorNote>
      ) : active.isPending && !view ? (
        <div role="status" aria-label="Loading Fidelity Foundation" className="flex flex-col gap-3">
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ) : (
        <GrillSplitPane
          repo={repo}
          mobileDocumentsOpen={mobileDocumentsOpen}
          onMobileDocumentsOpenChange={setMobileDocumentsOpen}
          conversation={
            <Panel
              title={
                <span className="inline-flex items-center gap-2">
                  <span>Conversation</span>
                  {conversationStatus && (
                    <Badge
                      variant={
                        conversationStatus === 'working'
                          ? 'info'
                          : conversationStatus === 'waiting'
                            ? 'attention'
                            : 'positive'
                      }
                      className="normal-case"
                      role="status"
                      aria-label={
                        conversationStatus === 'working'
                          ? 'Working'
                          : conversationStatus === 'waiting'
                            ? 'Waiting for user'
                            : 'Done'
                      }
                    >
                      {conversationStatus === 'working' && (
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 rounded-full bg-current motion-safe:animate-pulse motion-reduce:animate-none"
                        />
                      )}
                      {conversationStatus === 'working'
                        ? 'Working'
                        : conversationStatus === 'waiting'
                          ? 'Waiting for user'
                          : 'Done'}
                    </Badge>
                  )}
                </span>
              }
              aria-label="Fidelity Foundation conversation"
              actions={session && (
                <Button
                  size="sm"
                  variant="tertiary"
                  disabled={!!activeTurn}
                  onClick={() => {
                    setPreset(session.preset)
                    setCustomSelection(false)
                    setCustomPaths(null)
                    setGuidanceDraft(null)
                    setCoverageMode('optional')
                    setStartPending(false)
                    setCreatedView(null)
                    setGuidanceOpen(false)
                    setMobileDocumentsOpen(false)
                    setOptimisticMessages([])
                    followingLatest.current = true
                    setConversationAtLatest(true)
                    setUnreadAgentMessages(false)
                    setNewSession(true)
                  }}
                >
                  New Grill session
                </Button>
              )}
              className={`flex min-w-0 flex-col ${mobile ? 'min-h-0 flex-1' : 'min-h-[420px]'} desk:min-h-0 desk:flex-1`}
              bodyClassName="flex min-h-0 flex-1 flex-col"
              flush
            >
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <div
                    ref={conversationLog}
                    role="log"
                    aria-label="Grill conversation"
                    aria-live="polite"
                    tabIndex={0}
                    onScroll={() => {
                      const log = conversationLog.current
                      if (log) {
                        const atLatest =
                          log.scrollHeight - log.scrollTop - log.clientHeight <= 24
                        followingLatest.current = atLatest
                        setConversationAtLatest(atLatest)
                        if (atLatest) setUnreadAgentMessages(false)
                      }
                    }}
                    className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
                  >
                    {!session && events.length === 0 && (
                      <p className="max-w-prose text-sm text-muted">
                        Start with your project intention. The agent will ask focused questions and update the documents as the project takes shape.
                      </p>
                    )}
                    {conversationEntries.map((entry) =>
                      entry.kind === 'optimistic-message'
                        ? (
                          <OptimisticMessageItem
                            key={`optimistic-${entry.message.id}`}
                            message={entry.message}
                            onRetry={sendMessage}
                            sendPending={sendMessageMutation.isPending}
                          />
                        )
                        : entry.kind === 'activity-group'
                        ? (
                          <ActivityGroup
                            key={`activity-${entry.group.key}`}
                            group={entry.group}
                            expanded={
                              entry.group.turnId === expandedActivityTurnId &&
                              entry.group.latestSeq === latestActivitySeq
                            }
                          />
                        )
                        : entry.kind === 'notice'
                        ? <NoticeItem key={entry.event.id} event={entry.event} />
                        : entry.kind === 'files'
                        ? (
                          <FilesChanged
                            key={entry.event.id}
                            event={entry.event}
                            onOpen={openDocument}
                          />
                        )
                        : (
                          <EventItem
                            key={entry.event.id}
                            event={entry.event}
                            questionAnswerDisabled={questionAnswerDisabled}
                            isQuestionAnswered={(question) =>
                              questionHasAnswer(question, entry.event.seq, events, optimisticMessages)
                            }
                            onQuestionAnswer={onQuestionAnswer}
                          />
                        ),
                    )}
                    {activeTurn?.status === 'running' && (
                      <WorkingTime startedAt={activeTurn.updated_at} />
                    )}
                    {activeTurn?.status === 'queued' && (
                      <p role="status" className="text-xs text-muted">Waiting for the coding agent…</p>
                    )}
                  </div>
                  {!conversationAtLatest && (
                    <>
                      {unreadAgentMessages && (
                        <span
                          role="status"
                          className="absolute bottom-14 left-1/2 z-10 -translate-x-1/2 rounded-control bg-ink px-2 py-0.5 text-caption text-inverse"
                        >
                          New messages
                        </span>
                      )}
                      <Button
                        className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2"
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          const log = conversationLog.current
                          if (!log) return
                          log.scrollTop = log.scrollHeight
                          followingLatest.current = true
                          setConversationAtLatest(true)
                          setUnreadAgentMessages(false)
                        }}
                      >
                        <ArrowDownIcon aria-hidden />
                        Jump to latest
                      </Button>
                    </>
                  )}
                </div>
                {eventStream.error && (
                  <div role="alert" className="flex items-center justify-between gap-3 border-t border-line px-4 py-2 text-xs text-critical-ink">
                    <span>Live updates stopped: {eventStream.error}</span>
                    <Button size="sm" variant="tertiary" onClick={eventStream.reconnect}>Reconnect</Button>
                  </div>
                )}
                <GrillComposer
                  repo={repo}
                  session={session}
                  guidance={{
                    preset: selectedPreset,
                    customDocumentPaths: customActive ? appliedCustomPaths : null,
                    coverageMode,
                    pending: !session && customActive && appliedCustomPaths === null,
                  }}
                  onStartPendingChange={setStartPending}
                  turnActive={!!activeTurn}
                  sendPending={sendMessageMutation.isPending}
                  onSendMessage={(input) => sendMessage(input)}
                  onSessionCreated={(created) => {
                    setNewSession(false)
                    setCreatedView(created)
                  }}
                />
              </div>
            </Panel>
          }
          documents={
            <GrillDocuments
              repo={repo}
              session={session}
              guidance={guidance}
              onCloseGuidance={() => setGuidanceOpen(false)}
              onGuidanceChange={(paths) =>
                setGuidanceDraft(paths.map((path) => path.replace(/^\.fidelity\//, '')))
              }
              onApplyGuidance={applyGuidance}
              applyingGuidance={changePreset.isPending}
              guidanceError={guidanceError}
              requestedPath={requestedDocument}
              onRequestHandled={() => setRequestedDocument(null)}
            />
          }
        />
      )}
    </Page>
  )
}

interface OptimisticMessage {
  id: string
  payload: { sessionId: string } & GrillSendBody
  afterSeq: number
  scope: string
  turnId?: string
  status: 'sending' | 'failed'
  error?: string
}

type ConversationItem =
  | ConversationEntry
  | { kind: 'optimistic-message'; message: OptimisticMessage }

function insertOptimisticMessages(
  entries: ConversationEntry[],
  messages: OptimisticMessage[],
): ConversationItem[] {
  const result: ConversationItem[] = [...entries]
  for (const message of messages) {
    const index = result.findIndex((entry) => {
      const latestSeq =
        entry.kind === 'activity-group'
          ? entry.group.firstSeq
          : entry.kind === 'optimistic-message'
            ? entry.message.afterSeq
            : entry.event.seq
      return latestSeq > message.afterSeq
    })
    result.splice(
      index < 0 ? result.length : index,
      0,
      { kind: 'optimistic-message', message },
    )
  }
  return result
}

function matchesOptimisticMessage(message: OptimisticMessage, event: GrillEvent): boolean {
  if (!isUserMessageEvent(event) || event.seq <= message.afterSeq) {
    return false
  }
  if (message.turnId && event.payload.turn_id !== message.turnId) return false
  if (event.payload.text !== message.payload.text) return false
  const eventAttachments = event.payload.attachments ?? []
  return Array.isArray(eventAttachments) &&
    eventAttachments.length === message.payload.attachments.length &&
    eventAttachments.every((attachment, index) => attachment === message.payload.attachments[index])
}

function isUserMessageEvent(event: GrillEvent): boolean {
  return event.kind === 'message' &&
    (event.payload.role === 'user' || (event.payload.role === undefined && event.by !== null))
}

function questionHasAnswer(
  question: string,
  questionSeq: number,
  events: GrillEvent[],
  optimisticMessages: OptimisticMessage[],
): boolean {
  const answerPrefix = `Question: ${question}\nAnswer:`
  const hasAnswer = (text: string) =>
    text.startsWith(answerPrefix) && text.slice(answerPrefix.length).trim().length > 0

  return events.some(
    (event) =>
      isUserMessageEvent(event) &&
      event.seq > questionSeq &&
      typeof event.payload.text === 'string' &&
      hasAnswer(event.payload.text),
  ) || optimisticMessages.some(
    (message) =>
      message.status !== 'failed' &&
      message.afterSeq >= questionSeq &&
      hasAnswer(message.payload.text),
  )
}

function EventItem({
  event,
  questionAnswerDisabled,
  isQuestionAnswered,
  onQuestionAnswer,
}: {
  event: GrillEvent
  questionAnswerDisabled: boolean
  isQuestionAnswered: (question: string) => boolean
  onQuestionAnswer: (question: string, answer: string) => void
}) {
  const payload = event.payload
  if (event.kind === 'message') {
    const assistant = payload.role === 'assistant'
    const text = typeof payload.text === 'string' ? payload.text : ''
    if (!text) return null
    const parsed = assistant
      ? parseGrillMessage(text)
      : { parts: [{ kind: 'text' as const, text }], invalidQuestionCount: 0 }
    if (parsed.parts.length === 0 && parsed.invalidQuestionCount === 0) return null
    return (
      <div className={`flex w-full ${assistant ? 'justify-start' : 'justify-end'}`}>
        <article
          aria-label={assistant ? 'Agent message' : 'Your message'}
          className={`w-fit min-w-0 max-w-[80%] rounded-sm border border-line p-3 ${
            assistant ? 'bg-card' : 'bg-paper-2'
          }`}
        >
          <h2 className="mb-2 font-mono text-caption font-semibold tracking-wider text-muted uppercase">
            {assistant ? 'Agent' : 'You'}
          </h2>
          {parsed.parts.map((part, index) => (
            part.kind === 'text'
              ? <MarkdownContent key={`text-${index}`} text={part.text} />
              : (
                <GrillQuestionCard
                  key={`question-${index}`}
                  question={part.question}
                  disabled={
                    questionAnswerDisabled ||
                    isQuestionAnswered(part.question.question)
                  }
                  onAnswer={onQuestionAnswer}
                />
              )
          ))}
          {parsed.invalidQuestionCount > 0 && (
            <p role="status" className="text-xs text-muted">
              A question card could not be displayed. You can still answer in Message the Grill.
            </p>
          )}
        </article>
      </div>
    )
  }
  if (event.kind === 'activity') {
    return <ActivityItem event={event} />
  }
  if (event.kind === 'error') {
    return (
      <ErrorNote>
        {typeof payload.error === 'string' ? payload.error : 'The Grill turn failed.'}
      </ErrorNote>
    )
  }
  if (event.kind === 'status' && payload.state === 'failed') {
    return <p role="alert" className="text-sm text-critical-ink">The coding agent turn failed. Review the error above before continuing.</p>
  }
  return null
}

function OptimisticMessageItem({
  message,
  onRetry,
  sendPending,
}: {
  message: OptimisticMessage
  onRetry: (payload: OptimisticMessage['payload'], retryId?: string) => void
  sendPending: boolean
}) {
  return (
    <div className="flex w-full justify-end">
      <article
        aria-label="Your message"
        className="w-fit min-w-0 max-w-[80%] rounded-sm border border-line bg-paper-2 p-3"
      >
        <h2 className="mb-2 font-mono text-caption font-semibold tracking-wider text-muted uppercase">
          You
        </h2>
        <MarkdownContent text={message.payload.text} />
        {message.status === 'sending' ? (
          <p role="status" aria-label="Sending message" className="mt-2 text-xs text-muted">
            Sending…
          </p>
        ) : (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <p role="alert" aria-label="Message failed to send" className="text-xs text-critical-ink">
              {message.error ? `Message failed to send: ${message.error}` : 'Message failed to send.'}
            </p>
            <Button
              size="sm"
              variant="secondary"
              disabled={sendPending}
              onClick={() => onRetry(message.payload, message.id)}
            >
              Retry
            </Button>
          </div>
        )}
      </article>
    </div>
  )
}

type ActivityCategory =
  | 'read'
  | 'search'
  | 'command'
  | 'file_change'
  | 'subagent'
  | 'web'
  | 'other'

interface GrillActivityGroup {
  turnId: string
  key: string
  firstSeq: number
  latestSeq: number
  events: GrillEvent[]
  progress: GrillEvent | null
  plan: GrillEvent | null
  notices: GrillEvent[]
  tasks: GrillEvent[]
}

type ConversationEntry =
  | { kind: 'event'; event: GrillEvent }
  | { kind: 'notice'; event: GrillEvent }
  | { kind: 'files'; event: GrillEvent }
  | { kind: 'activity-group'; group: GrillActivityGroup }

function groupActivityEvents(events: GrillEvent[]): ConversationEntry[] {
  const entries: ConversationEntry[] = []
  const groups = new Map<string, GrillActivityGroup>()
  // A message splits a turn's activity so work done after it renders below it.
  let segment = 0
  for (const event of events) {
    if (event.kind !== 'activity' && event.kind !== 'progress') {
      if (event.kind === 'message') segment += 1
      entries.push({ kind: 'event', event })
      continue
    }
    if (event.kind === 'progress' && !progressLabel(event)) continue
    if (event.kind === 'progress' && event.payload.stage === 'files') {
      entries.push({ kind: 'files', event })
      segment += 1
      continue
    }
    if (
      event.kind === 'progress' &&
      event.payload.stage === 'notice' &&
      event.payload.severity !== 'info'
    ) {
      entries.push({ kind: 'notice', event })
      segment += 1
      continue
    }
    const turnId =
      typeof event.payload.turn_id === 'string' && event.payload.turn_id
        ? event.payload.turn_id
        : `unassigned-${event.seq}`
    const groupKey = `${turnId}:${segment}`
    let group = groups.get(groupKey)
    if (!group) {
      group = { turnId, key: groupKey, firstSeq: event.seq, latestSeq: event.seq, events: [], progress: null, plan: null, notices: [], tasks: [] }
      groups.set(groupKey, group)
      entries.push({ kind: 'activity-group', group })
    }
    group.firstSeq = Math.min(group.firstSeq, event.seq)
    group.latestSeq = Math.max(group.latestSeq, event.seq)
    if (event.kind === 'activity') group.events.push(event)
    else if (event.payload.stage === 'notice') group.notices.push(event)
    else if (event.payload.stage === 'task') {
      const at = group.tasks.findIndex((task) => task.payload.task_id === event.payload.task_id)
      if (at >= 0) group.tasks[at] = event
      else group.tasks.push(event)
    } else if (event.payload.stage === 'plan') {
      if (!group.plan || event.seq > group.plan.seq) group.plan = event
    } else if (!group.progress || event.seq > group.progress.seq) group.progress = event
  }
  // Transient progress only belongs to a turn's newest segment; earlier ones are settled.
  const newestByTurn = new Map<string, GrillActivityGroup>()
  for (const group of groups.values()) newestByTurn.set(group.turnId, group)
  for (const group of groups.values()) {
    if (newestByTurn.get(group.turnId) !== group) group.progress = null
  }
  // A settled group left with nothing to show (only transient status) would render empty.
  const visible = entries.filter(
    (entry) =>
      entry.kind !== 'activity-group' ||
      entry.group.events.length ||
      entry.group.plan ||
      entry.group.tasks.length ||
      entry.group.notices.length ||
      entry.group.progress,
  )
  return visible.sort((a, b) => {
    const aSeq = a.kind === 'activity-group' ? a.group.firstSeq : a.event.seq
    const bSeq = b.kind === 'activity-group' ? b.group.firstSeq : b.event.seq
    return aSeq - bSeq
  })
}

function ActivityGroup({
  group,
  expanded,
}: {
  group: GrillActivityGroup
  expanded: boolean
}) {
  return (
    <details name="grill-activity" open={expanded} className="ml-1 border-l border-line pl-3">
      <summary className="cursor-pointer font-mono text-xs text-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
        {summarizeGroup(group)}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        {group.plan && <PlanItem event={group.plan} />}
        {group.tasks.length > 0 && <TaskList tasks={group.tasks} />}
        {group.notices.map((notice) => <NoticeItem key={notice.id} event={notice} />)}
        {[...group.events, ...(group.progress ? [group.progress] : [])]
          .sort((a, b) => a.seq - b.seq)
          .map((event) =>
            event.kind === 'progress'
              ? <ProgressItem key={event.id} event={event} />
              : <ActivityItem key={event.id} event={event} />,
          )}
      </div>
    </details>
  )
}

function summarizeGroup(group: GrillActivityGroup): string {
  if (group.events.length) return summarizeActivity(group.events)
  const parts: string[] = []
  if (group.plan) parts.push('Plan')
  if (group.tasks.length) parts.push(pluralize(group.tasks.length, 'background task'))
  if (group.notices.length) {
    parts.push(
      group.notices.length === 1
        ? noticeText(group.notices[0]?.payload.label, 80) || '1 notice'
        : pluralize(group.notices.length, 'notice'),
    )
  }
  return parts.join(' · ') || 'Agent activity'
}

function ProgressItem({ event }: { event: GrillEvent }) {
  const label = progressLabel(event)
  if (!label) return null
  const detail = progressDetail(event)
  if (!detail) return <p role="status" className="font-mono text-xs text-muted">{label}</p>
  return (
    <details className="font-mono text-xs text-muted">
      <summary role="status" className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
        {label}
      </summary>
      <p className="mt-1 whitespace-pre-wrap border-l border-line pl-3">{detail}</p>
    </details>
  )
}

function progressDetail(event: GrillEvent): string | null {
  if (event.payload.stage !== 'thinking') return null
  const detail = event.payload.detail
  if (typeof detail !== 'string') return null
  return detail.replace(/\p{Cc}/gu, ' ').trim().slice(0, 600) || null
}

interface PlanEntry {
  text: string
  status: 'pending' | 'in_progress' | 'completed'
}

function planEntries(event: GrillEvent): PlanEntry[] {
  const items = event.payload.items
  if (!Array.isArray(items)) return []
  return items.flatMap((item): PlanEntry[] => {
    if (!item || typeof item !== 'object') return []
    const { text, status } = item as Record<string, unknown>
    if (typeof text !== 'string' || !text.trim()) return []
    return [{
      text: text.slice(0, 200),
      status: status === 'completed' || status === 'in_progress' ? status : 'pending',
    }]
  })
}

function PlanItem({ event }: { event: GrillEvent }) {
  const entries = planEntries(event)
  if (!entries.length) return null
  const done = entries.filter((entry) => entry.status === 'completed').length
  return (
    <div className="font-mono text-xs text-muted">
      <p>Plan · {done}/{entries.length} done</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {entries.map((entry, index) => (
          <li key={index} className={entry.status === 'in_progress' ? 'text-ink' : undefined}>
            <span aria-hidden>
              {entry.status === 'completed' ? '✓' : entry.status === 'in_progress' ? '›' : '○'}
            </span>{' '}
            <span className={entry.status === 'completed' ? 'line-through' : undefined}>{entry.text}</span>
            <span className="sr-only">
              {entry.status === 'completed' ? ' (done)' : entry.status === 'in_progress' ? ' (in progress)' : ' (pending)'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function noticeText(value: unknown, limit = 240): string {
  return typeof value === 'string' ? value.replace(/\p{Cc}/gu, ' ').trim().slice(0, limit) : ''
}

function NoticeItem({ event }: { event: GrillEvent }) {
  const label = noticeText(event.payload.label)
  if (!label) return null
  const detail = noticeText(event.payload.detail)
  const severity = event.payload.severity
  const prefix = severity === 'error' ? 'Error' : severity === 'warning' ? 'Warning' : null
  return (
    <p
      className={`font-mono text-xs ${severity === 'error' ? 'text-critical-ink' : severity === 'warning' ? 'text-ink' : 'text-muted'}`}
    >
      {prefix && <span className="sr-only">{prefix}: </span>}
      <span aria-hidden>{severity === 'info' ? '·' : '!'}</span> {label}
      {detail && <span className="text-muted"> · {detail}</span>}
    </p>
  )
}

function TaskList({ tasks }: { tasks: GrillEvent[] }) {
  return (
    <ul className="flex flex-col gap-0.5 font-mono text-xs text-muted" aria-label="Background tasks">
      {tasks.map((task) => {
        const state = task.payload.state
        const detail = noticeText(task.payload.detail, 300)
        const uses = task.payload.tool_uses
        const duration = task.payload.duration_ms
        return (
          <li key={String(task.payload.task_id)} className={state === 'failed' ? 'text-critical-ink' : undefined}>
            <span aria-hidden>
              {state === 'completed' ? '✓' : state === 'failed' ? '✕' : state === 'stopped' ? '■' : '›'}
            </span>{' '}
            {noticeText(task.payload.label, 200)}
            <span className="sr-only">
              {` (${state === 'completed' ? 'done' : state === 'failed' ? 'failed' : state === 'stopped' ? 'stopped' : 'running'})`}
            </span>
            {typeof uses === 'number' && uses > 0 ? ` · ${pluralize(uses, 'tool call')}` : ''}
            {typeof duration === 'number' && duration >= 0 ? ` · ${formatActivityDuration(duration)}` : ''}
            {detail && <span> · {detail}</span>}
          </li>
        )
      })}
    </ul>
  )
}

interface ChangedFile {
  path: string
  action: 'created' | 'edited'
}

function filesChanged(event: GrillEvent): ChangedFile[] {
  const items = event.payload.items
  if (!Array.isArray(items)) return []
  return items.flatMap((item): ChangedFile[] => {
    if (!item || typeof item !== 'object') return []
    const { path, action } = item as Record<string, unknown>
    if (typeof path !== 'string' || !path.trim()) return []
    return [{ path: path.slice(0, 300), action: action === 'created' ? 'created' : 'edited' }]
  })
}

function FilesChanged({
  event,
  onOpen,
}: {
  event: GrillEvent
  onOpen: (path: string) => void
}) {
  const files = filesChanged(event)
  if (!files.length) return null
  return (
    <div className="ml-1 border-l border-line pl-3 font-mono text-xs text-muted">
      <p>Files changed · {files.length}</p>
      <ul className="mt-1 flex flex-col gap-0.5">
        {files.map((file) => (
          <li key={file.path}>
            <button
              type="button"
              className="text-left text-ink underline decoration-line underline-offset-2 hover:decoration-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink"
              onClick={() => onOpen(file.path)}
              aria-label={`Open ${file.path}`}
            >
              {file.path}
            </button>{' '}
            <span>({file.action})</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function progressLabel(event: GrillEvent): string | null {
  const stage = event.payload.stage
  if (stage === 'plan') return planEntries(event).length ? 'Plan' : null
  if (stage === 'notice' || stage === 'task') return noticeText(event.payload.label) || null
  if (stage === 'files') return filesChanged(event).length ? 'Files changed' : null
  if (stage === 'thinking') return 'Thinking'
  if (stage === 'intent') {
    if (typeof event.payload.label !== 'string') return null
    const label = event.payload.label.replace(/\p{Cc}/gu, '').trim().slice(0, 120)
    return label || null
  }
  if (stage === 'skill') {
    const label = event.payload.label
    if (label === 'Using skill') return 'Using skill'
    if (typeof label !== 'string') return 'Using skill'
    const skillName = label.startsWith('Using skill: ')
      ? label.slice('Using skill: '.length)
      : label.startsWith('Using ')
        ? label.slice('Using '.length)
        : ''
    return /^[A-Za-z0-9._-]{1,64}$/.test(skillName)
      ? `Using skill: ${skillName}`
      : 'Using skill'
  }
  return null
}

function summarizeActivity(events: GrillEvent[]): string {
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
  for (const event of events) {
    const category = activityCategory(event)
    const rawCount = event.payload.count
    counts[category] +=
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0
        ? Math.floor(rawCount)
        : 1
    if (event.payload.state === 'failed') failures += 1
    const duration = event.payload.duration_ms
    if (typeof duration === 'number' && Number.isFinite(duration) && duration >= 0) {
      durationMs += duration
    }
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
  if (durationMs) parts.push(formatActivityDuration(durationMs))
  return parts.join(' · ') || 'Agent activity'
}

function pluralize(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

function activityCategory(event: GrillEvent): ActivityCategory {
  const category = event.payload.category
  if (
    category === 'read' ||
    category === 'search' ||
    category === 'command' ||
    category === 'file_change' ||
    category === 'subagent' ||
    category === 'web' ||
    category === 'other'
  ) {
    return category
  }
  const label = typeof event.payload.label === 'string' ? event.payload.label.toLowerCase() : ''
  if (label === 'read' || label === 'read file' || label === 'view') return 'read'
  if (label === 'grep' || label === 'search files') return 'search'
  if (label === 'bash' || label === 'run command') return 'command'
  if (['edit', 'edit file', 'edit files', 'create', 'create file', 'write', 'write file']
    .includes(label)) return 'file_change'
  return 'other'
}

function ActivityItem({ event }: { event: GrillEvent }) {
  const state = event.payload.state
  const label = activityLabel(event)
  const path = typeof event.payload.path === 'string' ? ` · ${event.payload.path}` : ''
  const description =
    typeof event.payload.description === 'string' && event.payload.description.trim()
      ? ` · ${event.payload.description.replace(/\p{Cc}/gu, ' ').trim().slice(0, 120)}`
      : ''
  const nested = event.payload.subagent === true
  const query = noticeText(event.payload.query, 120)
  const url = noticeText(event.payload.url, 200)
  const result = resultInfo(event.payload.result)
  const outcome = [
    query ? `“${query}”` : '',
    url,
    result.hits === undefined ? '' : pluralize(result.hits, 'hit'),
    result.exitCode ? `exit ${result.exitCode}` : '',
  ].filter(Boolean).map((part) => ` · ${part}`).join('')
  const change = changeInfo(event.payload.change)
  const duration =
    typeof event.payload.duration_ms === 'number' &&
    Number.isFinite(event.payload.duration_ms) &&
    event.payload.duration_ms >= 0
      ? ` · ${formatActivityDuration(event.payload.duration_ms)}`
      : ''
  return (
    <div className={`font-mono text-xs text-muted${nested ? ' ml-4' : ''}`}>
      <p role={state === 'running' ? 'status' : undefined}>
        {state === 'done'
          ? 'Completed'
          : state === 'failed'
            ? 'Failed'
            : state === 'stopped'
              ? 'Stopped'
              : 'Working'}: {label}{path}{description}{outcome}{change ? ` · +${change.added} −${change.removed}` : ''}{duration}
      </p>
      {result.error && <p className="ml-4 text-critical-ink">{result.error}</p>}
      {(result.output || change?.preview.length) ? (
        <details className="ml-4">
          <summary className="cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ink">
            {result.output ? 'Output' : 'Changes'}
          </summary>
          <pre className="mt-1 overflow-x-auto whitespace-pre-wrap border-l border-line pl-3">
            {result.output ?? change?.preview.join('\n')}
          </pre>
        </details>
      ) : null}
    </div>
  )
}

function resultInfo(value: unknown): {
  hits?: number
  exitCode?: number
  output?: string
  error?: string
} {
  if (!value || typeof value !== 'object') return {}
  const { hits, exit_code: exitCode, output, error } = value as Record<string, unknown>
  return {
    ...(typeof hits === 'number' && hits >= 0 ? { hits: Math.floor(hits) } : {}),
    ...(typeof exitCode === 'number' ? { exitCode } : {}),
    ...(typeof output === 'string' && output.trim() ? { output: output.slice(0, 500) } : {}),
    ...(typeof error === 'string' && error.trim() ? { error: noticeText(error, 300) } : {}),
  }
}

function changeInfo(value: unknown): { added: number; removed: number; preview: string[] } | null {
  if (!value || typeof value !== 'object') return null
  const { added, removed, preview } = value as Record<string, unknown>
  if (typeof added !== 'number' || typeof removed !== 'number') return null
  return {
    added,
    removed,
    preview: Array.isArray(preview)
      ? preview.filter((line): line is string => typeof line === 'string').slice(0, 6)
      : [],
  }
}

function activityLabel(event: GrillEvent): string {
  const category = activityCategory(event)
  if (category === 'read') return 'Read file'
  if (category === 'search') return 'Search files'
  if (category === 'command') return 'Run command'
  if (category === 'subagent') return 'Delegate to subagent'
  if (category === 'web') return event.payload.label === 'Fetch web page' ? 'Fetch web page' : 'Search the web'
  const label = event.payload.label
  if (category === 'other') {
    if (label === 'glob' || label === 'Find files') return 'Find files'
    if (label === 'ls' || label === 'List files') return 'List files'
    return 'Agent action'
  }
  if (
    label === 'Create file' ||
    label === 'Edit file' ||
    label === 'Edit files' ||
    label === 'Write file'
  ) {
    return label
  }
  return 'Change file'
}

function mergeActivityEvents(events: GrillEvent[]): GrillEvent[] {
  const bySeq = new Map<number, GrillEvent>()
  for (const event of events) {
    const activitySeq = event.payload.activity_seq
    const state = event.payload.state
    if (
      event.kind === 'activity' &&
      typeof activitySeq === 'number' &&
      state !== 'running'
    ) {
      const started = bySeq.get(activitySeq)
      if (started?.kind === 'activity') {
        bySeq.set(activitySeq, {
          ...started,
          payload: {
            ...started.payload,
            state,
            ...(typeof event.payload.duration_ms === 'number'
              ? { duration_ms: event.payload.duration_ms }
              : {}),
            ...(event.payload.result ? { result: event.payload.result } : {}),
          },
        })
      } else {
        bySeq.set(event.seq, {
          ...event,
          payload: {
            turn_id: event.payload.turn_id,
            label: 'Agent activity',
            state,
            ...(typeof event.payload.duration_ms === 'number'
              ? { duration_ms: event.payload.duration_ms }
              : {}),
            ...(event.payload.result ? { result: event.payload.result } : {}),
          },
        })
      }
      continue
    }
    bySeq.set(event.seq, event)
  }

  const terminalStates = new Map<string, string>()
  for (const event of events) {
    if (event.kind !== 'status' || typeof event.payload.turn_id !== 'string') continue
    const state = event.payload.state
    if (state === 'completed') terminalStates.set(event.payload.turn_id, 'done')
    if (state === 'failed' || state === 'needs_reconciliation') {
      terminalStates.set(event.payload.turn_id, 'failed')
    }
    if (state === 'stopped') terminalStates.set(event.payload.turn_id, 'stopped')
  }
  for (const [seq, event] of bySeq) {
    if (
      event.kind !== 'activity' ||
      event.payload.state !== 'running' ||
      typeof event.payload.turn_id !== 'string'
    ) {
      continue
    }
    const terminalState = terminalStates.get(event.payload.turn_id)
    if (terminalState) {
      bySeq.set(seq, { ...event, payload: { ...event.payload, state: terminalState } })
    }
  }
  return [...bySeq.values()].sort((a, b) => a.seq - b.seq)
}

function WorkingTime({ startedAt }: { startedAt: string }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(interval)
  }, [])
  const started = Date.parse(startedAt)
  const elapsed = Number.isFinite(started) ? Math.max(0, now - started) : 0
  return (
    <p role="timer" aria-label="Agent working time" className="font-mono text-xs text-muted">
      Working · {formatElapsed(elapsed)}
    </p>
  )
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000)
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

function formatActivityDuration(milliseconds: number): string {
  if (milliseconds < 1000) return `${Math.round(milliseconds)}ms`
  if (milliseconds < 10_000) return `${(milliseconds / 1000).toFixed(1)}s`
  return formatElapsed(milliseconds)
}
