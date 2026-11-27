import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import type { Me } from '@/api/types'
import { DEMO_URL, fixtures } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { ServerSettingsScreen } from '../ServerSettingsScreen'

const render = () => renderApp(<ServerSettingsScreen />, { route: '/settings', path: '/settings' })

function spyPut() {
  const bodies: unknown[] = []
  server.use(
    http.put(`${DEMO_URL}/server/settings`, async ({ request }) => {
      const body = (await request.json()) as { capacity: number }
      bodies.push(body)
      if (body.capacity === 13) return HttpResponse.json({ detail: 'capacity: 13 is unlucky' }, { status: 422 })
      return HttpResponse.json({ ...fixtures.settingsServer, capacity: body.capacity })
    }),
  )
  return bodies
}

const capacity = () => screen.findByRole('spinbutton', { name: 'Runs at once' })

describe('ServerSettingsScreen', () => {
  it('shows the server, slots in use, projects and identity', async () => {
    render()
    expect(await screen.findByText(fixtures.server.name)).toBeInTheDocument()
    expect(screen.getByText(DEMO_URL)).toBeInTheDocument()
    expect(await screen.findByRole('progressbar', { name: 'Slots in use' })).toHaveAttribute('aria-valuetext', '2 / 2')
    const link = await screen.findByRole('link', { name: /billing-engine-v2/ })
    expect(link).toHaveAttribute('href', '/p/billing-engine-v2/settings')
    expect(screen.getByText(/yes — every role/)).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Roles' })).toBeInTheDocument()
  })

  it('saves the capacity with PUT {capacity}', async () => {
    const bodies = spyPut()
    const user = userEvent.setup()
    render()
    const input = await capacity()
    await user.clear(input)
    await user.type(input, '5')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(bodies).toEqual([{ capacity: 5 }]))
  })

  it('shows why a capacity is invalid, before and after asking the server', async () => {
    const bodies = spyPut()
    const user = userEvent.setup()
    render()
    const input = await capacity()
    await user.clear(input)
    await user.type(input, '60')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Capacity is a whole number from 1 to 50')).toBeInTheDocument()
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(bodies).toEqual([])

    await user.clear(input)
    await user.type(input, '13')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    const field = input.closest('div')!
    expect(await within(field).findByText('capacity: 13 is unlucky')).toBeInTheDocument()
  })

  it('disables the capacity for non-admins, with the reason', async () => {
    const me: Me = { ...fixtures.me, admin: false, kind: 'person', repos: { 'billing-engine-v2': 'superuser' } }
    server.use(http.get(`${DEMO_URL}/me`, () => HttpResponse.json(me)))
    render()
    await waitFor(async () => expect(await capacity()).toBeDisabled())
    expect(screen.getByText('This needs the Admin role')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })
})
