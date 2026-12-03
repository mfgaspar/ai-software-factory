import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { renderApp } from '@/test/render'

const card = () => screen.findByRole('article', { name: 'billing-engine-v2' })

describe('ProjectsScreen', () => {
  it('shows the project cards first, with no list above them', async () => {
    renderApp(null, { route: '/' })
    expect(await screen.findByRole('list', { name: 'Projects' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'For you' })).not.toBeInTheDocument()
  })

  it('each card carries its For you, collapsed to a highlighted count', async () => {
    renderApp(null, { route: '/' })
    const c = await card()
    expect(await within(c).findByText('2 running · 3 done')).toBeInTheDocument()
    expect(within(c).queryByText('Pending')).not.toBeInTheDocument()
    const forYou = within(c).getByRole('region', { name: 'For you in billing-engine-v2' })
    const toggle = await within(forYou).findByRole('button', { name: /^For you\s*7$/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(forYou).queryAllByTestId('advisory-row')).toHaveLength(0)
  })

  it('opens to compact rows with their action, then the quiet counts', async () => {
    const user = userEvent.setup()
    renderApp(null, { route: '/' })
    const forYou = within(await card()).getByRole('region', { name: 'For you in billing-engine-v2' })
    await user.click(await within(forYou).findByRole('button', { name: /^For you/ }))
    const rows = within(forYou).getAllByTestId('advisory-row')
    expect(rows).toHaveLength(7)
    expect(rows[0].dataset.key).toBe('CB-6')
    expect(within(rows[0]).getByRole('button', { name: 'Review Plan CB-6' })).toBeInTheDocument()
    expect(within(rows[0]).getByRole('button', { name: 'Show me CB-6' })).toBeInTheDocument()
    expect(within(forYou).getByRole('link', { name: '4 not started yet' })).toHaveAttribute(
      'href',
      expect.stringContaining('/p/billing-engine-v2?'),
    )
    expect(within(forYou).getByRole('link', { name: '2 waiting on others' })).toBeInTheDocument()
  })
})
