import { Cross2Icon, FilePlusIcon } from '@radix-ui/react-icons'
import { useEffect, useRef, type ReactNode } from 'react'
import { Button } from '@/ui'
import { cn } from '@/lib/cn'
import {
  ACCEPTED_ATTACHMENT_EXTENSIONS,
  assessAttachments,
  attachmentDisplayName,
  formatAttachmentBytes,
} from './attachments'

export interface AttachmentPickerProps {
  files: File[]
  onChange: (files: File[]) => void
  disabled?: boolean
  storedPaths?: Array<string | undefined>
  actions?: ReactNode
}

const accept = ACCEPTED_ATTACHMENT_EXTENSIONS.join(',')

export function AttachmentPicker({ files, onChange, disabled = false, storedPaths = [], actions }: AttachmentPickerProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const assessment = assessAttachments(files)

  useEffect(() => {
    folderInput.current?.setAttribute('webkitdirectory', '')
    folderInput.current?.setAttribute('directory', '')
  }, [])

  const addFiles = (selected: FileList | null) => {
    if (!selected || disabled) return
    const next = [...files]
    const seen = new Set(files.map((file) => `${attachmentDisplayName(file)}:${file.size}:${file.lastModified}`))
    for (const file of Array.from(selected)) {
      const key = `${attachmentDisplayName(file)}:${file.size}:${file.lastModified}`
      if (!seen.has(key)) {
        seen.add(key)
        next.push(file)
      }
    }
    onChange(next)
  }

  const clearInput = (input: HTMLInputElement) => {
    input.value = ''
  }

  return (
    <section aria-label="Attachments" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p aria-live="polite" className="font-mono text-xs text-muted">
          {files.length} {files.length === 1 ? 'file' : 'files'} selected
        </p>
        <p aria-live="polite" className="font-mono text-xs text-muted">
          {formatAttachmentBytes(assessment.totalBytes)} total
        </p>
        <p className="text-xs text-muted">Maximum 10 files, 10 MiB each, 25 MiB total.</p>
        <input
          ref={fileInput}
          type="file"
          multiple
          accept={accept}
          className="sr-only"
          aria-label="Choose files"
          data-testid="attach-input"
          disabled={disabled}
          onChange={(event) => {
            addFiles(event.target.files)
            clearInput(event.target)
          }}
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          accept={accept}
          className="sr-only"
          aria-label="Choose folder"
          disabled={disabled}
          onChange={(event) => {
            addFiles(event.target.files)
            clearInput(event.target)
          }}
        />
        <div className="flex gap-2">
          <Button
            variant="tertiary"
            size="sm"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            <FilePlusIcon /> Add files
          </Button>
          <Button
            variant="tertiary"
            size="sm"
            disabled={disabled}
            onClick={() => folderInput.current?.click()}
          >
            Add folder
          </Button>
        </div>
        {actions && <div className="ml-auto flex items-center gap-2">{actions}</div>}
      </div>
      {files.length > 0 && (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5">
          {files.map((file, index) => {
            const name = storedPaths[index] ?? attachmentDisplayName(file)
            return (
              <li
                key={`${name}:${file.size}:${file.lastModified}:${index}`}
                className={cn(
                  'inline-flex items-center gap-1 rounded-sm border border-line bg-card px-2 py-1 font-mono text-xs',
                  assessment.issues.some((issue) => issue.file === file) && 'border-critical text-critical-ink',
                )}
              >
                <span title={name}>{name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  disabled={disabled}
                  onClick={() => onChange(files.filter((_, fileIndex) => fileIndex !== index))}
                  className="inline-flex size-4 items-center justify-center rounded-sm text-muted hover:text-ink disabled:pointer-events-none disabled:opacity-50"
                >
                  <Cross2Icon aria-hidden className="size-3" />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {assessment.issues.length > 0 && (
        <ul aria-label="Attachment problems" className="flex flex-col gap-1 text-xs text-critical-ink">
          {assessment.issues.map(({ file, message }, index) => (
            <li key={`${attachmentDisplayName(file)}:${message}:${index}`}>
              Remove {attachmentDisplayName(file)}: {message}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
