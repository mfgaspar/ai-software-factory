import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button } from '../Button'
import { Tip, TooltipProvider } from '../Tooltip'

describe('Tip', () => {
  it('shows on focus', async () => {
    const user = userEvent.setup()
    render(
      <TooltipProvider delayDuration={0}>
        <Tip content="Opens the step log">
          <Button>Inspect</Button>
        </Tip>
      </TooltipProvider>,
    )
    await user.tab()
    expect(screen.getByRole('button', { name: 'Inspect' })).toHaveFocus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Opens the step log')
  })

  it('explains a disabled button through a focusable wrapper', async () => {
    const user = userEvent.setup()
    render(
      <TooltipProvider delayDuration={0}>
        <Tip content="Approving needs the Tech lead role">
          <Button disabled>Approve</Button>
        </Tip>
      </TooltipProvider>,
    )
    await user.tab()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Approving needs the Tech lead role')
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled()
  })

  it('renders the child alone without content', () => {
    render(
      <TooltipProvider>
        <Tip content={undefined}>
          <Button>Plain</Button>
        </Tip>
      </TooltipProvider>,
    )
    expect(screen.getByRole('button', { name: 'Plain' })).toBeInTheDocument()
  })
})
