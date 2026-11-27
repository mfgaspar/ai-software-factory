import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Button } from '../Button'
import { ToastProvider, toast, useToast } from '../Toast'

function Raise() {
  const { toast: show } = useToast()
  return <Button onClick={() => show({ title: 'Run started', description: 'BILL-1 on implement.' })}>Go</Button>
}

describe('Toast', () => {
  it('shows a message raised from a hook', async () => {
    render(
      <ToastProvider>
        <Raise />
      </ToastProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Go' }))
    expect(await screen.findByText('Run started')).toBeInTheDocument()
    expect(screen.getByText('BILL-1 on implement.')).toBeInTheDocument()
  })

  it('shows an error raised imperatively', async () => {
    render(<ToastProvider />)
    act(() => {
      toast({ title: '403 Forbidden', description: 'Approving needs the Tech lead role.', variant: 'error' })
    })
    expect(await screen.findByText('403 Forbidden')).toBeInTheDocument()
    expect(screen.getByText('Approving needs the Tech lead role.')).toBeInTheDocument()
  })
})
