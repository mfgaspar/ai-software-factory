import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { fixtures } from '@/test/msw/handlers'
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
