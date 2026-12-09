import { PaperPlaneIcon, StopIcon } from '@radix-ui/react-icons'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import type {
  GrillAttachment,
  GrillCoverageMode,
  GrillPreset,
  GrillSendBody,
  GrillSessionInfo,
  GrillSessionView,
} from '@/api/types'
import { AttachmentPicker } from '@/features/project-new/AttachmentPicker'
import { assessAttachments } from '@/features/project-new/attachments'
import { Button, Field, Spinner, Textarea, Tip } from '@/ui'
import {
  useStartGrill,
  useStopGrill,
  useUploadGrillAttachments,
} from './api'

/** What a new Grill session starts with; travels together from the screen to the composer. */
export interface GrillStartGuidance {
  preset: GrillPreset
  /** null means "use the preset's documents"; an array is the applied Custom selection. */
  customDocumentPaths: string[] | null
  coverageMode: GrillCoverageMode
  /** Custom selected but its document paths are not applied yet. */
  pending: boolean
}

interface ComposerFile {
  file: File
  /** Set once the file has been uploaded to the session. */
  attachment?: GrillAttachment
}

export function GrillComposer({
  repo,
  session,
  guidance,
  onStartPendingChange,
  turnActive,
  sendPending,
  onSendMessage,
  onSessionCreated,
}: {
  repo: string
  session: GrillSessionInfo | null
  guidance: GrillStartGuidance
  onStartPendingChange: (pending: boolean) => void
  turnActive: boolean
  sendPending: boolean
  onSendMessage: (input: { sessionId: string } & GrillSendBody) => void
  onSessionCreated: (view: GrillSessionView) => void
}) {
  const { can } = useCan()
  const work = can('work', repo)
  const start = useStartGrill(repo)
  const upload = useUploadGrillAttachments(repo)
  const stop = useStopGrill(repo)
  const [draft, setDraft] = useState('')
  const [entries, setEntries] = useState<ComposerFile[]>([])
  const [error, setError] = useState<string | null>(null)
  const files = useMemo(() => entries.map((entry) => entry.file), [entries])
  const assessment = assessAttachments(files)
  const busy = start.isPending || upload.isPending || sendPending
  const canSubmit =
    work.allowed && !busy && !!draft.trim() && (files.length === 0 || assessment.canUpload)
  const primaryDisabled = turnActive
    ? !work.allowed || stop.isPending
    : !canSubmit || guidance.pending
  const uploadedPaths = entries.map((entry) => entry.attachment?.relative_path)

  const changeFiles = (next: File[]) => {
    setEntries((current) =>
      next.map((file) => current.find((entry) => entry.file === file) ?? { file }),
    )
  }

  const startSession = async (intention: string): Promise<GrillSessionInfo> => {
    onStartPendingChange(true)
    try {
      const created = await start.mutateAsync({
        intention,
        preset: guidance.preset,
        coverage_mode: guidance.coverageMode,
        ...(guidance.customDocumentPaths === null
          ? {}
          : { custom_document_paths: guidance.customDocumentPaths }),
      })
      if (!created.session) throw new Error('The server did not create an active Grill session.')
      onSessionCreated(created)
      return created.session
    } finally {
      onStartPendingChange(false)
    }
  }

  /** Uploads files not yet stored; keeps successful uploads so a retry skips them. */
  const uploadPending = async (sessionId: string): Promise<GrillAttachment[]> => {
    const missing = entries.filter((entry) => !entry.attachment)
    let uploaded = entries
    if (missing.length) {
      const received = await upload.mutateAsync({
        sessionId,
        files: missing.map((entry) => entry.file),
      })
      uploaded = entries.map((entry) => {
        const index = missing.indexOf(entry)
        return index < 0 ? entry : { ...entry, attachment: received[index] }
      })
      setEntries(uploaded)
    }
    return uploaded.flatMap((entry) => (entry.attachment ? [entry.attachment] : []))
  }

  const submit = async () => {
    if (!canSubmit) return
    const text = draft.trim()
    setError(null)
    try {
      const activeSession = session ?? (await startSession(text))
      const attachments = await uploadPending(activeSession.id)
      onSendMessage({
        sessionId: activeSession.id,
        key: crypto.randomUUID(),
        text,
        attachments: attachments.map((attachment) => attachment.id),
      })
      setDraft('')
      setEntries([])
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  const onStop = async () => {
    if (!session) return
    setError(null)
    try {
      await stop.mutateAsync(session.id)
    } catch (reason) {
      setError(errorMessage(reason))
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line p-4">
      {guidance.pending && (
        <p role="status" className="text-xs text-muted">
          Apply the custom document selection before starting the Grill.
        </p>
      )}
      <Field
        label={session ? 'Message the Grill' : 'Project intention'}
        hint={session ? 'Enter sends; Shift+Enter adds a line.' : 'Start with what this project should achieve.'}
        error={error ?? undefined}
      >
        <Textarea
          rows={3}
          aria-label={session ? 'Message the Grill' : 'Project intention'}
          placeholder={session ? 'Ask, clarify, or add a decision…' : 'What are you building, and why?'}
          value={draft}
          disabled={!work.allowed || busy}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </Field>
      <AttachmentPicker
        files={files}
        onChange={changeFiles}
        disabled={!work.allowed || busy}
        storedPaths={uploadedPaths}
        actions={
          <>
            {!work.allowed && work.reason && <span className="text-xs text-muted">{work.reason}</span>}
            <Tip content={work.allowed ? undefined : work.reason}>
              <Button
                variant={turnActive ? 'tertiary' : 'primary'}
                size="sm"
                disabled={primaryDisabled}
                aria-label={turnActive ? (stop.isPending ? 'Stopping agent response' : 'Stop agent response') : undefined}
                aria-busy={busy || turnActive || stop.isPending || undefined}
                onClick={() => void (turnActive ? onStop() : submit())}
              >
                {turnActive ? (
                  <>
                    <Spinner />
                    <StopIcon aria-hidden />
                    {stop.isPending ? 'Stopping…' : 'Stop'}
                  </>
                ) : (
                  <>
                    {busy ? <Spinner /> : <PaperPlaneIcon aria-hidden />}
                    {session ? 'Send' : 'Start Grill'}
                  </>
                )}
              </Button>
            </Tip>
          </>
        }
      />
    </div>
  )
}
