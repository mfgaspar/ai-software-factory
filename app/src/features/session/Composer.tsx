import { PaperPlaneIcon, StopIcon } from '@radix-ui/react-icons'
import { useMemo, useState, type KeyboardEvent } from 'react'
import { useCan } from '@/api/access'
import { useUploadDocuments } from '@/api/queries'
import type { HeaderState } from '@/api/types'
import { AttachmentPicker } from '@/features/project-new/AttachmentPicker'
import { assessAttachments } from '@/features/project-new/attachments'
import { Button, Textarea, Tip } from '@/ui'
import { useSendMessage, useSendNow, useSession, useStopSession } from './api'

/**
 * Where a person talks to Compose. Never disabled because Compose is busy (a message then
 * queues and goes when it is free), only for someone without the `work` permission.
 * Enter sends, Shift+Enter adds a line; Stop shows while Compose works.
 */
export function Composer({ repo, state }: { repo: string; state: HeaderState }) {
  const { can } = useCan()
  const work = can('work', repo)
  const send = useSendMessage(repo)
  const upload = useUploadDocuments(repo)
  const stop = useStopSession(repo)
  const sendNow = useSendNow(repo)
  const items = useSession(repo).data?.items
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<File[]>([])
  // The stored path of each file once uploaded, so a failed send doesn't upload it again.
  const [paths, setPaths] = useState<Array<string | undefined>>([])
  const assessment = useMemo(() => assessAttachments(files), [files])

  const working = state.state === 'working'
  const sending = send.isPending || upload.isPending
  const ready = work.allowed && !sending && (draft.trim() !== '' || files.length > 0) && (files.length === 0 || assessment.canUpload)
  const firstQueued = items?.find((i) => i.kind === 'message' && i.payload.delivery === 'queued')

  const changeFiles = (next: File[]) => {
    setPaths(next.map((f) => paths[files.indexOf(f)]))
    setFiles(next)
  }

  const submit = async () => {
    if (!ready) return
    try {
      let stored = paths
      const missing = files.filter((_, i) => !stored[i])
      if (missing.length) {
        const result = await upload.mutateAsync(missing)
        let next = 0
        stored = files.map((_, i) => stored[i] ?? result.documents[next++].path)
        setPaths(stored)
      }
      await send.mutateAsync({ text: draft.trim(), attachments: stored.filter((p): p is string => !!p) })
      setDraft('')
      setFiles([])
      setPaths([])
    } catch {
      // Keep the draft (and what was uploaded) to try again; the error is shown as a toast.
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void submit()
    }
  }

  return (
    <div className="flex flex-col gap-2 border-t border-line p-4">
      {state.queued > 0 && (
        <div role="status" className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
          <span>
            {working ? `${state.queued} queued · sends when Compose is free` : `${state.queued} queued · held — Send now to deliver`}
          </span>
          {!working && firstQueued && (
            <Button
              size="sm"
              variant="ghost"
              disabled={!work.allowed}
              loading={sendNow.isPending}
              onClick={() => sendNow.mutate(firstQueued.id)}
            >
              Send now
            </Button>
          )}
        </div>
      )}
      <Textarea
        rows={3}
        aria-label="Message Compose"
        placeholder="Message Compose… Enter sends, Shift+Enter adds a line"
        value={draft}
        disabled={!work.allowed}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 sm:flex-1">
          <AttachmentPicker files={files} onChange={changeFiles} disabled={!work.allowed || sending} storedPaths={paths} />
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {!work.allowed && work.reason && <span className="text-xs text-muted">{work.reason}</span>}
          {working && (
            <Button variant="tertiary" size="sm" disabled={!work.allowed} loading={stop.isPending} onClick={() => stop.mutate()}>
              <StopIcon aria-hidden /> Stop
            </Button>
          )}
          <Tip content={work.allowed ? undefined : work.reason}>
            <Button variant="primary" size="sm" loading={sending} disabled={!ready} onClick={() => void submit()}>
              <PaperPlaneIcon aria-hidden /> Send
            </Button>
          </Tip>
        </div>
      </div>
    </div>
  )
}
