import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { WorkItem } from '@/api/types'
import { fixtures } from '@/test/msw/handlers'
import { WorkItemTrendChart } from '../WorkItemTrendChart'

const item = (type: WorkItem['type'], created: Date): WorkItem => ({
  ...fixtures.workItems[0],
  type,
  created_at: created.toISOString(),
})

describe('WorkItemTrendChart', () => {
  it('renders heatmap squares in one row with an accessible data table', () => {
    const start = new Date(2026, 10, 1)
    const end = new Date(2026, 10, 4)
    const { container } = render(
      <WorkItemTrendChart
        items={[
          item('feature', new Date(2026, 10, 1, 10)),
          item('bug', new Date(2026, 10, 2, 10)),
          item('bug', new Date(2026, 10, 2, 11)),
          item('bug', new Date(2026, 10, 2, 12)),
          ...Array.from({ length: 5 }, (_, index) => item('feature', new Date(2026, 10, 3, index))),
        ]}
        window={{ since: start.toISOString(), until: end.toISOString() }}
        loading={false}
        error={false}
      />,
    )

    const heatmap = screen.getByRole('img', { name: 'Features and bugs activity squares, daily totals' })
    expect(heatmap).toHaveClass('flex-nowrap')
    const cells = container.querySelectorAll('[data-activity-level]')
    expect(cells).toHaveLength(3)
    expect(cells[0]).toHaveAttribute('data-feature-count', '1')
    expect(cells[0]).toHaveAttribute('data-bug-count', '0')
    expect(cells[1]).toHaveAttribute('data-feature-count', '0')
    expect(cells[1]).toHaveAttribute('data-bug-count', '3')
    expect(cells[0]).toHaveTextContent('1')
    expect(cells[1]).toHaveTextContent('3')
    expect(cells[2]).toHaveTextContent('5')
    expect(cells[0]).toHaveClass('flex-1')
    expect(cells[0]).toHaveAttribute('data-activity-tone', 'green')
    expect(cells[0]).toHaveClass('bg-activity-green-soft', 'text-positive-ink')
    expect(cells[1]).toHaveAttribute('data-activity-tone', 'yellow')
    expect(cells[1]).toHaveClass('bg-activity-yellow', 'text-ink')
    expect(cells[2]).toHaveAttribute('data-activity-tone', 'red')
    expect(cells[2]).toHaveClass('bg-activity-red', 'text-inverse')
    const table = screen.getByRole('table', { name: 'Features and bugs created over time' })
    const firstDay = within(table).getByRole('row', { name: /Nov 1/ })
    const secondDay = within(table).getByRole('row', { name: /Nov 2/ })
    expect(within(firstDay).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['1', '0'])
    expect(within(secondDay).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['0', '3'])
  })

  it('surfaces failures loading activity instead of showing an incomplete chart', () => {
    render(<WorkItemTrendChart items={[]} window={{}} loading={false} error />)

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load activity.')
    expect(screen.queryByRole('img', { name: /activity squares/ })).not.toBeInTheDocument()
  })
})
