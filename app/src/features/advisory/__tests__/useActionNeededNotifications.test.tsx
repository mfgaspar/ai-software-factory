import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AdvisoryRow } from '../lists'
import { groupSuggestions } from '../lists'
import { useActionNeededNotifications } from '../useActionNeededNotifications'
import { fixtures } from '@/test/msw/handlers'
import { renderApp } from '@/test/render'

const item = fixtures.workItems.find((workItem) => workItem.key === 'CB-7')!
const row = groupSuggestions(
  [{ repo: 'billing-engine-v2', items: [item] }],
  { ...fixtures.me, admin: true, repos: {} },
).forYou[0]!

function Harness({
  initialRows = [],
  notifications,
}: {
  initialRows?: AdvisoryRow[]
  notifications: { show: (notification: { title: string; body: string }) => Promise<boolean> } | null
}) {
  const [rows, setRows] = useState(initialRows)
  const [serverId, setServerId] = useState('srv_demo')
  useActionNeededNotifications({ serverId, rows, loading: false, notifications })
  return (
    <>
      <button onClick={() => setRows([row])}>Add action</button>
      <button onClick={() => setRows([])}>Clear actions</button>
      <button onClick={() => setServerId('srv_other')}>Switch server</button>
    </>
  )
}

function renderHarness(props: React.ComponentProps<typeof Harness>) {
  return renderApp(<Harness {...props} />, {
    routes: [{ path: '*', element: <Harness {...props} /> }],
  })
}

afterEach(() => vi.restoreAllMocks())

describe('useActionNeededNotifications', () => {
  it('silently baselines initial and switched-server items, deduplicates polling, and alerts again after clearing', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const show = vi.fn().mockResolvedValue(true)
    const user = userEvent.setup()
    renderHarness({ initialRows: [row], notifications: { show } })

    await user.click(screen.getByRole('button', { name: 'Switch server' }))
    expect(show).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Clear actions' }))
    await user.click(screen.getByRole('button', { name: 'Add action' }))
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('button', { name: 'Add action' }))
    expect(show).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Clear actions' }))
    await user.click(screen.getByRole('button', { name: 'Add action' }))
    await waitFor(() => expect(show).toHaveBeenCalledTimes(2))
  })

  it('shows an in-app toast while focused instead of an OS notification', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const show = vi.fn().mockResolvedValue(true)
    const user = userEvent.setup()
    renderHarness({ notifications: { show } })

    await user.click(screen.getByRole('button', { name: 'Add action' }))

    expect(await screen.findByText('Action needed in billing-engine-v2')).toBeInTheDocument()
    expect(show).not.toHaveBeenCalled()
  })
})
