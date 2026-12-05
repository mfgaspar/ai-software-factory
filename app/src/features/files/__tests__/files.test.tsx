import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import { withAttachments } from '@/features/project-new/BrainstormPanel'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value: string }) => <pre data-testid="monaco">{value}</pre>,
  loader: { config: () => {} },
}))
vi.mock('@/lib/monaco', () => ({ JSON_THEME: 'test', YAML_THEME: 'test', defineThemes: () => {} }))

const REPO = 'billing-engine-v2'

describe('Changed files on a work item', () => {
  it('lists what the item changed and shows a file’s content when clicked', async () => {
    const user = userEvent.setup()
    const key = fixtures.items.completed.key
    renderApp(null, { route: `/p/${REPO}/items/${key}` })
    const panel = await screen.findByRole('region', { name: 'Changed files' })
    const rows = await within(panel).findAllByRole('button', { name: /, (added|modified)$/ })
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      'assets/logo.png, added',
      'src/export.py, modified',
      'tests/test_export.py, added',
    ])
    expect(within(panel).getByText(/017-csv-export · its worktree/)).toBeInTheDocument()
    expect(within(rows[0]).getByText('binary')).toBeInTheDocument()
    expect(within(rows[1]).getByText('+12')).toBeInTheDocument()

    await user.click(rows[1])
    const sheet = await screen.findByRole('dialog', { name: 'src/export.py' })
    expect(await within(sheet).findByLabelText('File content')).toHaveTextContent('def export():')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(rows[0])
    const binary = await screen.findByRole('dialog', { name: 'assets/logo.png' })
    expect(await within(binary).findByText(/binary file \(2\.0 KB\)/)).toBeInTheDocument()
  })
})

describe('Attachments in Brainstorm', () => {
  it('attaches uploaded files to the opening message without sending them as sources', async () => {
    const starts: Record<string, unknown>[] = []
    const uploads: number[] = []
    server.use(
      http.get(`${DEMO_URL}/repos/${REPO}/foundation/documents`, () => HttpResponse.json({
        working: [],
        published: [],
        published_commit: null,
      })),
      http.post(`${DEMO_URL}/repos/:repo/documents`, async ({ request }) => {
        expect(request.headers.get('content-type')).toMatch(/^multipart\/form-data; boundary=/)
        uploads.push(((await request.text()).match(/name="files"/g) ?? []).length)
        const documents = [{ path: '.clarity/attachments/spec.md', size: 6 }]
        return HttpResponse.json({ documents }, { status: 201 })
      }),
      http.post(`${DEMO_URL}/repos/:repo/brainstorm`, async ({ request }) => {
        starts.push((await request.json()) as Record<string, unknown>)
        return HttpResponse.json({ run_id: 'run_new', status: 'running', warnings: [] }, { status: 202 })
      }),
    )
    const user = userEvent.setup()
    renderApp(null, { route: `/p/${REPO}/foundation` })
    await screen.findByRole('region', { name: 'Brainstorm' })
    const input = screen.getByTestId('attach-input') as HTMLInputElement
    await user.upload(input, [
      new File(['# Spec'], 'spec.md', { type: 'text/markdown' }),
      new File(['%PDF'], 'contract.pdf', { type: 'application/pdf' }),
    ])
    const chips = await screen.findByRole('list', { name: 'Attached files' })
    expect(uploads).toEqual([]) // files are uploaded only when the message is submitted
    expect(within(chips).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['spec.md', 'contract.pdf'])
    await user.click(within(chips).getByRole('button', { name: 'Remove contract.pdf' }))
    await user.type(screen.getByLabelText('Opening message'), 'A shop')
    await user.click(screen.getByRole('button', { name: 'Start Brainstorming' }))
    await waitFor(() => expect(starts).toHaveLength(1))
    expect(uploads).toEqual([1]) // only the remaining file is uploaded
    expect(starts[0]).not.toHaveProperty('sources')
    expect(starts[0].message).toBe(withAttachments('A shop', ['.clarity/attachments/spec.md']))
  })
})

describe('withAttachments', () => {
  it('lists the files after the message, with a default when there is no text', () => {
    expect(withAttachments('Hi', [])).toBe('Hi')
    expect(withAttachments('', ['a.md'])).toBe('Please read the attached files.\n\nAttached files (read them before you reply):\n- a.md')
  })
})
