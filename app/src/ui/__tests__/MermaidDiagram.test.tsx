import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownContent } from '../MarkdownContent'

const render_ = vi.fn()
vi.mock('mermaid', () => ({
  default: { initialize: vi.fn(), render: (...args: unknown[]) => render_(...args) },
}))

const FLOW = '```mermaid\nflowchart LR\n  a[User] --> b[Page]\n```'

describe('Mermaid diagrams in markdown', () => {
  it('draws a mermaid block as a diagram', async () => {
    render_.mockResolvedValue({ svg: '<svg data-testid="drawn"><title>x</title></svg>' })
    render(<MarkdownContent text={`Before\n\n${FLOW}`} />)
    expect(await screen.findByTestId('drawn')).toBeInTheDocument()
    expect(render_).toHaveBeenCalledWith(expect.any(String), 'flowchart LR\n  a[User] --> b[Page]')
    expect(screen.queryByRole('button', { name: 'Copy code' })).not.toBeInTheDocument()
  })

  it('falls back to the source when a diagram cannot be drawn', async () => {
    render_.mockRejectedValue(new Error('Parse error'))
    render(<MarkdownContent text={FLOW} />)
    expect(await screen.findByText(/could not be drawn/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
  })

  it('leaves other code blocks alone', () => {
    render(<MarkdownContent text={'```ts\nconst a = 1\n```'} />)
    expect(screen.getByRole('button', { name: 'Copy code' })).toBeInTheDocument()
    expect(render_).not.toHaveBeenCalledWith(expect.anything(), 'const a = 1')
  })
})
