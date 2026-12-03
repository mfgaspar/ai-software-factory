import { screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderApp } from '@/test/render'

describe('ProjectsScreen', () => {
  it('opens on what needs you across projects, then the projects', async () => {
    renderApp(null, { route: '/' })
    const forYou = await screen.findByRole('region', { name: 'For you' })
    expect((await within(forYou).findAllByText('billing-engine-v2')).length).toBeGreaterThan(0)
    const projects = screen.getByRole('list', { name: 'Projects' })
    expect(forYou.compareDocumentPosition(projects) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('project cards carry one summary line instead of the six-number grid', async () => {
    renderApp(null, { route: '/' })
    const card = await screen.findByRole('article', { name: 'billing-engine-v2' })
    expect(await within(card).findByText('4 need you · 2 running · 3 done')).toBeInTheDocument()
    expect(within(card).queryByText('Pending')).not.toBeInTheDocument()
  })
})
