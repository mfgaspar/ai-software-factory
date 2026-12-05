import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AttachmentPicker } from '../AttachmentPicker'
import {
  assessAttachments,
  formatAttachmentBytes,
  MAX_ATTACHMENT_FILE_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
} from '../attachments'

function file(name: string, size = 0): File {
  const result = new File([], name)
  Object.defineProperty(result, 'size', { value: size })
  return result
}

describe('attachment preflight', () => {
  it('blocks_more_than_ten_files_or_more_than_25_mb', () => {
    const exactlyAtLimits = Array.from({ length: 10 }, (_, index) =>
      file(`file-${index}.md`, index === 9 ? 7 * 1024 * 1024 : 2 * 1024 * 1024),
    )
    expect(assessAttachments(exactlyAtLimits).canUpload).toBe(true)
    expect(assessAttachments(exactlyAtLimits).totalBytes).toBe(MAX_ATTACHMENT_TOTAL_BYTES)

    const tooMany = assessAttachments([...exactlyAtLimits.slice(0, 9), file('ten.md'), file('eleven.md')])
    expect(tooMany.canUpload).toBe(false)
    expect(tooMany.issues.some(({ file: affected }) => affected.name === 'eleven.md')).toBe(true)

    const tooLargeInAggregate = assessAttachments([
      file('a.md', 10 * 1024 * 1024),
      file('b.md', 10 * 1024 * 1024),
      file('c.md', 5 * 1024 * 1024 + 1),
    ])
    expect(tooLargeInAggregate.canUpload).toBe(false)
    expect(tooLargeInAggregate.totalBytes).toBe(MAX_ATTACHMENT_TOTAL_BYTES + 1)
    expect(formatAttachmentBytes(tooLargeInAggregate.totalBytes)).toBe('25.1 MiB')
  })

  it('blocks_individual_files_over_10_mib_and_unsupported_types', () => {
    const assessment = assessAttachments([
      file('exactly-10-mib.md', MAX_ATTACHMENT_FILE_BYTES),
      file('too-large.md', MAX_ATTACHMENT_FILE_BYTES + 1),
      file('archive.zip'),
    ])

    expect(assessment.canUpload).toBe(false)
    expect(assessment.supportedFiles.map(({ name }) => name)).toEqual(['exactly-10-mib.md'])
    expect(assessment.issues.map(({ file: affected }) => affected.name)).toEqual(['too-large.md', 'archive.zip'])
  })

  it('selects_a_folder_and_allows_invalid_files_to_be_removed', async () => {
    function ControlledPicker() {
      const [files, setFiles] = useState<File[]>([])
      return <AttachmentPicker files={files} onChange={setFiles} />
    }

    const user = userEvent.setup({ applyAccept: false })
    render(<ControlledPicker />)
    const folderPicker = screen.getByLabelText('Choose folder') as HTMLInputElement
    expect(folderPicker).toHaveAttribute('webkitdirectory')

    const invalid = file('plan.zip', 4)
    Object.defineProperty(invalid, 'webkitRelativePath', { value: 'project/plan.zip' })
    const valid = file('notes.md', 6)
    Object.defineProperty(valid, 'webkitRelativePath', { value: 'project/docs/notes.md' })
    await user.upload(folderPicker, [invalid, valid])

    expect(screen.getByText('2 files selected')).toBeInTheDocument()
    expect(screen.getByText('10 B total')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Attachment problems' })).toHaveTextContent('project/plan.zip')
    await user.click(screen.getByRole('button', { name: 'Remove project/plan.zip' }))

    expect(screen.getByText('1 file selected')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Attachment problems' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Attached files' })).getByText('project/docs/notes.md')).toBeInTheDocument()
  })
})
