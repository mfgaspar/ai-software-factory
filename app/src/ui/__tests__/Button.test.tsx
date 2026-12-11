import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Link } from 'react-router-dom'
import { Button } from '../Button'

describe('Button', () => {
  it('defaults to a secondary type=button', () => {
    render(<Button>Save</Button>)
    const button = screen.getByRole('button', { name: 'Save' })
    expect(button).toHaveAttribute('type', 'button')
    expect(button.className).toContain('bg-paper')
  })

  it.each([
    ['primary', 'bg-ink'],
    ['secondary', 'border-control-edge'],
    ['tertiary', 'bg-card'],
    ['ghost', 'bg-transparent'],
    ['danger', 'bg-critical'],
  ] as const)('applies the %s variant', (variant, cls) => {
    render(<Button variant={variant}>Go</Button>)
    expect(screen.getByRole('button', { name: 'Go' }).className).toContain(cls)
  })

  it('renders its child with asChild', () => {
    render(
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Button asChild variant="primary">
          <Link to="/x">Open</Link>
        </Button>
      </MemoryRouter>,
    )
    const link = screen.getByRole('link', { name: 'Open' })
    expect(link).toHaveAttribute('href', '/x')
    expect(link.className).toContain('bg-ink')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('is busy and blocks clicks while loading', async () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        Start
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Start' })
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toBeDisabled()
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('does not fire when disabled', async () => {
    const onClick = vi.fn()
    render(
      <Button disabled variant="danger" onClick={onClick}>
        Abort
      </Button>,
    )
    const button = screen.getByRole('button', { name: 'Abort' })
    expect(button).toBeDisabled()
    expect(button.className).toContain('disabled:text-muted')
    await userEvent.click(button)
    expect(onClick).not.toHaveBeenCalled()
  })
})
