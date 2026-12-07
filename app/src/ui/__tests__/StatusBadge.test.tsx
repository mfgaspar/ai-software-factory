import { render, screen } from '@testing-library/react'
import { StatusBadge, WORK_ITEM_STATUSES, statusLabel } from '../StatusBadge'

describe('StatusBadge', () => {
  it.each([
    ['pending', 'Pending'],
    ['queued', 'Queued'],
    ['started', 'Running'],
    ['stopped', 'Stopped'],
    ['needs_attention', 'Needs Attention'],
    ['completed', 'Completed'],
    ['blocked', 'Blocked'],
    ['buggy', 'Buggy'],
  ])('labels %s as %s', (status, label) => {
    render(<StatusBadge status={status} />)
    expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('lists the work item statuses in dashboard order', () => {
    expect(WORK_ITEM_STATUSES.map(statusLabel)).toEqual([
      'Pending',
      'Queued',
      'Running',
      'Stopped',
      'Needs Attention',
      'Completed',
      'Blocked',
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
