import { render, screen } from '@testing-library/react'
import { StatusBadge, WORK_ITEM_STATUSES, statusLabel } from '../StatusBadge'

describe('StatusBadge', () => {
  it.each([
    ['pending', 'Pending'],
    ['queued', 'Queued'],
    ['started', 'Started'],
    ['stopped', 'Stopped'],
    ['needs_attention', 'Needs Attention'],
    ['completed', 'Completed'],
    ['buggy', 'Buggy'],
  ])('labels %s as %s', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('lists the seven statuses in dashboard order', () => {
    expect(WORK_ITEM_STATUSES.map(statusLabel)).toEqual([
      'Pending',
      'Queued',
      'Started',
      'Stopped',
      'Needs Attention',
      'Completed',
      'Buggy',
    ])
  })

  it('labels run states and falls back for unknown ones', () => {
    render(
      <>
        <StatusBadge status="running" />
        <StatusBadge status="weird_state" />
      </>,
    )
    expect(screen.getByText('Running')).toBeInTheDocument()
    expect(screen.getByText('weird_state')).toBeInTheDocument()
  })
})
