import { render, screen } from '@testing-library/react'
import { Terminal, type TerminalLine } from '../Terminal'

describe('Terminal', () => {
  const line: TerminalLine = { id: 'tool-1', kind: 'tool', text: 'Read file src/main.ts', time: '12:00:00' }

  it('uses the supplied line renderer', () => {
    const renderLine = vi.fn((row: TerminalLine) => <p data-testid="custom-row">{row.text}</p>)
    render(<Terminal lines={[line]} renderLine={renderLine} />)

    expect(renderLine).toHaveBeenCalledWith(line)
    expect(screen.getByTestId('custom-row')).toHaveTextContent('Read file src/main.ts')
    expect(screen.queryByText('Action:')).not.toBeInTheDocument()
  })

  it('preserves the default row presentation when no renderer is supplied', () => {
    render(<Terminal lines={[line]} />)

    expect(screen.getByRole('log', { name: 'Step log' })).toBeVisible()
    const row = screen.getByRole('log').querySelector('[data-kind="tool"]')
    expect(row).toHaveTextContent('Action: Read file src/main.ts')
    expect(row?.querySelector('span[aria-hidden="true"]')).toHaveTextContent('›')
    expect(screen.getByText('12:00:00')).toBeVisible()
  })
})
