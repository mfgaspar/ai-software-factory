import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'
import { expect, it } from 'vitest'
import type { FoundationDocumentIndex } from '@/api/types'
import { ConsolidationDocuments, documentChanges } from '@/features/foundation/ConsolidationDocuments'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'

const REPO = 'billing-engine-v2'
const INDEX_URL = `${DEMO_URL}/repos/${REPO}/foundation/documents`
const CONTENT_URL = `${INDEX_URL}/content`
const index: FoundationDocumentIndex = {
  working: [{ path: 'idea.md', size: 15 }],
  published: [{ path: 'goal/rules.md', size: 17 }],
  published_commit: 'e67e159bbbca',
}

function renderRail() {
  return renderApp(<ConsolidationDocuments repo={REPO} />, {
    route: '/documents',
    routes: [{ path: '*', element: <ConsolidationDocuments repo={REPO} /> }],
  })
}

function serveDocuments(documents = index) {
  server.use(
    http.get(INDEX_URL, () => HttpResponse.json(documents)),
    http.get(CONTENT_URL, ({ request }) => {
      const params = new URL(request.url).searchParams
      const text = params.get('state') === 'published' ? '# Published rules' : '# Working café'
      return HttpResponse.json({
        path: params.get('path'),
        text,
        size: new TextEncoder().encode(text).length,
      })
    }),
  )
}

it('shows_fidelity_names_in_document_rail', async () => {
  server.use(
    http.get(INDEX_URL, async () => {
      await new Promise((resolve) => setTimeout(resolve, 50))
      return HttpResponse.json(index)
    }),
  )
  renderRail()
  expect(screen.getByRole('status', { name: 'Loading Fidelity documents' })).toBeInTheDocument()

  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  expect(await within(rail).findByRole('region', { name: 'Published Fidelity documents' })).toBeInTheDocument()
  expect(within(rail).getByRole('button', { name: 'Toggle Working Fidelity documents' })).toHaveAttribute('aria-expanded', 'false')
  expect(within(rail).queryByRole('region', { name: 'Working Fidelity documents' })).not.toBeInTheDocument()
})

it('shows_published_and_working_consolidation_docs_together_without_tabs', async () => {
  serveDocuments()
  const user = userEvent.setup()
  renderRail()

  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await user.click(await within(rail).findByRole('button', { name: 'Toggle Working Fidelity documents' }))
  const working = await within(rail).findByRole('button', { name: 'idea.md' })
  const published = within(rail).getByRole('button', { name: 'goal/rules.md' })
  expect(working).toBeVisible()
  expect(published).toBeVisible()
  expect(within(working).getByText('Working')).toBeVisible()
  expect(within(published).getByText('Published')).toBeVisible()
  expect(within(rail).getByText('15 B')).toBeVisible()
  expect(within(rail).getByText('17 B')).toBeVisible()
  expect(screen.queryByRole('tab', { name: /published|working/i })).not.toBeInTheDocument()

  await user.click(within(rail).getByRole('button', { name: 'goal/rules.md' }))
  expect(await screen.findByRole('heading', { name: 'Published rules' })).toBeVisible()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
})

it('excludes_attachments_and_project_documents', async () => {
  const requests: string[] = []
  serveDocuments({
    ...index,
    working: [...index.working, { path: 'attachments/source.md', size: 42 }],
  })
  server.use(
    http.get(`${DEMO_URL}/repos/${REPO}/documents`, () => {
      requests.push('project documents')
      return HttpResponse.json({ documents: [{ path: 'README.md', size: 10 }] })
    }),
  )
  const user = userEvent.setup()
  renderRail()

  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await user.click(await within(rail).findByRole('button', { name: 'Toggle Working Fidelity documents' }))
  await waitFor(() => expect(within(rail).getByRole('button', { name: 'idea.md' })).toBeVisible())
  expect(within(rail).queryByRole('button', { name: 'attachments/source.md' })).not.toBeInTheDocument()
  expect(within(rail).queryByText('README.md')).not.toBeInTheDocument()
  expect(requests).toEqual([])
})

it('switches_between_read_only_markdown_and_code', async () => {
  const contentRequests: string[] = []
  serveDocuments()
  server.use(
    http.get(CONTENT_URL, ({ request }) => {
      const params = new URL(request.url).searchParams
      contentRequests.push(`${params.get('state')}:${params.get('path')}`)
      const text = '# Working café'
      return HttpResponse.json({ path: params.get('path'), text, size: 15 })
    }),
  )
  const user = userEvent.setup()
  renderRail()

  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await user.click(await within(rail).findByRole('button', { name: 'Toggle Working Fidelity documents' }))
  await user.click(await within(rail).findByRole('button', { name: 'idea.md' }))
  expect(await screen.findByRole('heading', { name: 'Working café' })).toBeVisible()
  expect(contentRequests).toEqual(['working:idea.md'])
  expect(screen.getByRole('tab', { name: 'Markdown' })).toHaveAttribute('aria-selected', 'true')

  await user.click(screen.getByRole('tab', { name: 'Raw Content' }))
  expect(screen.getByText('# Working café')).toBeVisible()
  expect(screen.queryByRole('heading', { name: 'Working café' })).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Document source')).toHaveClass('text-term-text')
})

it('toggles_published_and_working_document_groups_independently', async () => {
  serveDocuments()
  const user = userEvent.setup()
  renderRail()

  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  await within(rail).findByRole('button', { name: 'goal/rules.md' })
  const publishedToggle = within(rail).getByRole('button', { name: 'Toggle Published Fidelity documents' })
  const workingToggle = within(rail).getByRole('button', { name: 'Toggle Working Fidelity documents' })
  expect(publishedToggle).toHaveAttribute('aria-expanded', 'true')
  expect(workingToggle).toHaveAttribute('aria-expanded', 'false')
  expect(within(rail).getByRole('button', { name: 'goal/rules.md' })).toBeVisible()
  expect(within(rail).queryByRole('button', { name: 'idea.md' })).not.toBeInTheDocument()

  await user.click(workingToggle)
  expect(workingToggle).toHaveAttribute('aria-expanded', 'true')
  expect(within(rail).getByRole('button', { name: 'idea.md' })).toBeVisible()
  expect(publishedToggle).toHaveAttribute('aria-expanded', 'true')

  await user.click(publishedToggle)
  expect(publishedToggle).toHaveAttribute('aria-expanded', 'false')
  expect(within(rail).queryByRole('button', { name: 'goal/rules.md' })).not.toBeInTheDocument()
  expect(workingToggle).toHaveAttribute('aria-expanded', 'true')
  expect(within(rail).getByRole('button', { name: 'idea.md' })).toBeVisible()
})

type Changes = Record<string, 'updating' | 'changed' | 'added'>

function renderRailWith(initial: Changes) {
  let set: (next: Changes) => void = () => {}
  function Harness() {
    const [changes, setChanges] = useState(initial)
    set = setChanges
    return <ConsolidationDocuments repo={REPO} changes={changes} />
  }
  renderApp(<Harness />, { route: '/documents', routes: [{ path: '*', element: <Harness /> }] })
  return (next: Changes) => act(() => set(next))
}

const changesIndex: FoundationDocumentIndex = {
  working: [
    { path: 'a-untouched.md', size: 5 },
    { path: 'goal/rules.md', size: 20 },
    { path: 'z-new.md', size: 8 },
  ],
  published: [{ path: 'goal/rules.md', size: 17 }],
  published_commit: 'e67e159bbbca',
}

function serveDiffContent(texts: { published?: string; working: string }) {
  server.use(
    http.get(INDEX_URL, () => HttpResponse.json(changesIndex)),
    http.get(CONTENT_URL, ({ request }) => {
      const params = new URL(request.url).searchParams
      const state = params.get('state')
      if (state === 'published' && texts.published === undefined) {
        return HttpResponse.json({ detail: 'No such foundation document in this state' }, { status: 404 })
      }
      const text = state === 'published' ? (texts.published as string) : texts.working
      return HttpResponse.json({ path: params.get('path'), text, size: text.length })
    }),
  )
}

it('rail shows updating then changed badges', async () => {
  serveDiffContent({ published: 'x', working: 'y' })
  const update = renderRailWith({ 'goal/rules.md': 'updating' })
  const rail = await screen.findByRole('region', { name: 'Fidelity documents' })
  const working = await within(rail).findByRole('region', { name: 'Working Fidelity documents' })
  expect(within(working).getByText('Updating…')).toBeVisible()
  expect(within(rail).queryByText('Changed')).not.toBeInTheDocument()

  update({ 'goal/rules.md': 'changed' })
  expect(await within(rail).findByText('Changed')).toBeVisible()
  expect(within(rail).queryByText('Updating…')).not.toBeInTheDocument()
})

it('changed documents sort first', async () => {
  serveDiffContent({ published: 'x', working: 'y' })
  renderRailWith({ 'z-new.md': 'added', 'goal/rules.md': 'changed' })
  const working = await screen.findByRole('region', { name: 'Working Fidelity documents' })
  const names = within(working).getAllByRole('button').map((button) => button.getAttribute('aria-label'))
  expect(names).toEqual(['goal/rules.md', 'z-new.md', 'a-untouched.md'])
})

it('opening a changed document shows the diff', async () => {
  serveDiffContent({ published: 'one\ntwo', working: 'one\nthree' })
  renderRailWith({ 'goal/rules.md': 'changed' })
  const user = userEvent.setup()
  const working = await screen.findByRole('region', { name: 'Working Fidelity documents' })
  await user.click(within(working).getByRole('button', { name: 'goal/rules.md' }))

  const diff = await screen.findByRole('group', { name: 'Changes' })
  expect(within(diff).getByText('three').closest('[data-op]')).toHaveAttribute('data-op', 'add')
  expect(within(diff).getByText('two').closest('[data-op]')).toHaveAttribute('data-op', 'del')
  expect(within(diff).getByText('one').closest('[data-op]')).toHaveAttribute('data-op', 'same')

  await user.click(screen.getByRole('button', { name: 'Show document' }))
  expect(screen.queryByRole('group', { name: 'Changes' })).not.toBeInTheDocument()
  expect(await screen.findByRole('tab', { name: 'Markdown' })).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Show changes' }))
  expect(await screen.findByRole('group', { name: 'Changes' })).toBeVisible()
})

it('added document shows whole text as added', async () => {
  serveDiffContent({ working: 'first\nsecond' })
  renderRailWith({ 'z-new.md': 'added' })
  const user = userEvent.setup()
  const working = await screen.findByRole('region', { name: 'Working Fidelity documents' })
  expect(within(working).getByText('Added')).toBeVisible()
  await user.click(within(working).getByRole('button', { name: 'z-new.md' }))

  const diff = await screen.findByRole('group', { name: 'Changes' })
  for (const text of ['first', 'second']) {
    expect(within(diff).getByText(text).closest('[data-op]')).toHaveAttribute('data-op', 'add')
  }
})

it('an unchanged document opens without a diff toggle', async () => {
  serveDiffContent({ published: 'x', working: '# Plain' })
  renderRailWith({ 'goal/rules.md': 'changed' })
  const user = userEvent.setup()
  const working = await screen.findByRole('region', { name: 'Working Fidelity documents' })
  await user.click(within(working).getByRole('button', { name: 'a-untouched.md' }))
  expect(await screen.findByRole('heading', { name: 'Plain' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Show document' })).not.toBeInTheDocument()
})

it('maps the session header documents onto the rail paths', () => {
  expect(
    documentChanges([
      { path: '.consolidation/goal/rules.md', state: 'changed' },
      { path: '.consolidation/new.md', state: 'added' },
      { path: '.consolidation/odd.md', state: 'unknown' },
    ]),
  ).toEqual({ 'goal/rules.md': 'changed', 'new.md': 'added' })
})
