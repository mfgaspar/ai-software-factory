import { PaperPlaneIcon, StopIcon } from '@radix-ui/react-icons'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { useCan } from '@/api/access'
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

interface UploadedFile {
  file: File
  attachment: GrillAttachment
}

export function GrillComposer({
  repo,
  session,
  preset,
  customDocumentPaths,
  coverageMode,
  onStartPendingChange,
  turnActive,
  sendPending,
  onSendMessage,
  guidancePending,
  onSessionCreated,
}: {
  repo: string
  session: GrillSessionInfo | null
  preset: GrillPreset
  customDocumentPaths: string[] | null
  coverageMode: GrillCoverageMode
  onStartPendingChange: (pending: boolean) => void
  turnActive: boolean
  sendPending: boolean
  onSendMessage: (input: { sessionId: string } & GrillSendBody) => void
  guidancePending: boolean
  onSessionCreated: (view: GrillSessionView) => void
}) {
  const { can } = useCan()
  const work = can('work', repo)
  const start = useStartGrill(repo)
  const upload = useUploadGrillAttachments(repo)
  const stop = useStopGrill(repo)
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<File[]>([])
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>([])
  const [error, setError] = useState<string | null>(null)
  const assessment = useMemo(() => assessAttachments(files), [files])
  const sending = start.isPending || upload.isPending || sendPending
  const ready =
    work.allowed && !sending && !!draft.trim() && (files.length === 0 || assessment.canUpload)
  const actionDisabled = turnActive
    ? !work.allowed || stop.isPending
    : !ready || guidancePending
  const storedPaths = files.map(
    (file) => uploadedFiles.find((item) => item.file === file)?.attachment.relative_path,
  )

  const changeFiles = (next: File[]) => {
    setFiles(next)
    setUploadedFiles((current) => current.filter((item) => next.includes(item.file)))
  }

  const submit = async () => {
    if (!ready) return
    const text = draft.trim()
    setError(null)
    try {
      let activeSession = session
      if (!activeSession) {
        onStartPendingChange(true)
        try {
          const created = await start.mutateAsync({
            intention: text,
            preset,
            coverage_mode: coverageMode,
            ...(customDocumentPaths === null
              ? {}
              : { custom_document_paths: customDocumentPaths }),
          })
          if (!created.session) throw new Error('The server did not create an active Grill session.')
          activeSession = created.session
          onSessionCreated(created)
        } finally {
          onStartPendingChange(false)
        }
      }

      const byFile = new Map(uploadedFiles.map((item) => [item.file, item.attachment]))
      const missing = files.filter((file) => !byFile.has(file))
      if (missing.length) {
        const received = await upload.mutateAsync({ sessionId: activeSession.id, files: missing })
        missing.forEach((file, index) => byFile.set(file, received[index]))
      }
      const pendingUploads = files.flatMap((file) => {
        const attachment = byFile.get(file)
        return attachment ? [{ file, attachment }] : []
      })
      setUploadedFiles(pendingUploads)

      onSendMessage({
        sessionId: activeSession.id,
        key: crypto.randomUUID(),
        text,
        attachments: pendingUploads.map((item) => item.attachment.id),
      })
      setDraft('')
      setFiles([])
      setUploadedFiles([])
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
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
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line p-4">
      {guidancePending && (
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
          disabled={!work.allowed || sending}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </Field>
      <AttachmentPicker
        files={files}
        onChange={changeFiles}
        disabled={!work.allowed || sending}
        storedPaths={storedPaths}
        actions={
          <>
            {!work.allowed && work.reason && <span className="text-xs text-muted">{work.reason}</span>}
            <Tip content={work.allowed ? undefined : work.reason}>
              <Button
                variant={turnActive ? 'tertiary' : 'primary'}
                size="sm"
                disabled={actionDisabled}
                aria-label={turnActive ? (stop.isPending ? 'Stopping agent response' : 'Stop agent response') : undefined}
                aria-busy={sending || turnActive || stop.isPending || undefined}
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
                    {sending ? <Spinner /> : <PaperPlaneIcon aria-hidden />}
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
