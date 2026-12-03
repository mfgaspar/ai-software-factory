import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { renderApp } from '@/test/render'
import { WorkflowsScreen } from '../WorkflowsScreen'
import { lineOfStep, readableDefinition, stepIds } from '../graph'
import { fixtures } from '@/test/msw/handlers'
import { stringify } from 'yaml'

vi.mock('@/lib/monaco', () => ({ JSON_THEME: 'test', YAML_THEME: 'test', defineThemes: () => {} }))
vi.mock('@monaco-editor/react', () => ({
  default: ({ value }: { value: string }) => <pre data-testid="yaml-editor">{value}</pre>,
  loader: { config: () => {} },
}))

const route = '/p/billing-engine-v2/workflows'
const render = (search = '') => renderApp(<WorkflowsScreen />, { route: route + search, path: '/p/:repo/workflows' })

const nodeIds = (container: HTMLElement) =>
  within(container)
    .getAllByRole('button', { name: / step / })
    .map((b) => b.getAttribute('data-step-id'))

describe('WorkflowsScreen', () => {
  it('draws the automated workflow’s steps in order, with if, gate and do-while nodes', async () => {
    render()
    const graph = await screen.findByRole('list', { name: 'Workflow steps' })
    expect(nodeIds(graph)).toEqual(stepIds(fixtures.workflowAutomated.definition.steps))
    expect(nodeIds(graph).slice(0, 7)).toEqual([
      'constitution',
      'constitution-run',
      'specify',
      'clarify',
      'clarify-run',
      'clarify-gate',
      'plan',
    ])
    expect(screen.getByRole('button', { name: 'if step clarify' })).toHaveTextContent('{{ not inputs.skip_clarify }}')
    const gate = screen.getByRole('button', { name: 'gate step clarify-gate' })
    expect(gate).toHaveTextContent('approve')
    expect(gate).toHaveTextContent('on_reject: abort')
    const loop = screen.getByRole('button', { name: 'do-while step converge-loop' })
    expect(loop).toHaveTextContent('max_iterations: 3')
    expect(nodeIds(screen.getByRole('list', { name: 'Loop body of converge-loop' }))).toEqual([
      'converge',
      'open-tasks',
      'gaps-check',
      'implement-remaining',
      'remaining-tasks',
    ])
    expect(screen.getByRole('button', { name: 'command step analyze' })).toHaveTextContent('continue_on_error')
    expect(screen.getByRole('button', { name: 'command step specify' })).toHaveTextContent('model: {{ inputs.reasoning }}')
  })

  it('fills the Step Inspector with the selected node', async () => {
    const user = userEvent.setup()
    const { router } = render()
    await user.click(await screen.findByRole('button', { name: 'command step implement' }))
    const dl = screen.getByLabelText('Step implement')
    expect(within(dl).getByText('compose-implement')).toBeInTheDocument()
    expect(within(dl).getByText('{{ inputs.code }}')).toBeInTheDocument()
    expect(within(dl).getByText('allowed_tools')).toBeInTheDocument()
    expect(router.state.location.search).toContain('step=implement')
    expect(screen.getByRole('button', { name: 'command step implement' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: 'gate step clarify-gate' }))
    const gate = screen.getByLabelText('Step clarify-gate')
    expect(within(gate).getByText('approve · reject')).toBeInTheDocument()
    expect(within(gate).getByText('abort')).toBeInTheDocument()
  })

  it('keeps Save & Publish and the quick-add palette disabled with the reason', async () => {
    const user = userEvent.setup()
    render()
    const save = await screen.findByRole('button', { name: 'Save & Publish' })
    expect(save).toBeDisabled()
    for (const name of ['+ Input', '+ if Block', '+ Build Automated Step', '+ gate', '+ do-while']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    await user.hover(save.parentElement!)
    expect(await screen.findByRole('tooltip')).toHaveTextContent("Editing workflows isn't in the server API yet")
  })

  it('switches between Visual, Split and YAML views', async () => {
    const user = userEvent.setup()
    const { router } = render()
    // Split (default): graph and YAML.
    await screen.findByRole('list', { name: 'Workflow steps' })
    expect(await screen.findByTestId('yaml-editor')).toHaveTextContent('schema_version')
    expect(screen.getByRole('radio', { name: 'Split View' })).toHaveAttribute('aria-checked', 'true')

    await user.click(screen.getByRole('radio', { name: 'Visual Builder' }))
    expect(router.state.location.search).toContain('mode=visual')
    expect(screen.queryByTestId('yaml-editor')).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Workflow steps' })).toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: 'YAML Editor' }))
    expect(router.state.location.search).toContain('mode=yaml')
    expect(await screen.findByTestId('yaml-editor')).toBeInTheDocument()
    expect(screen.queryByRole('list', { name: 'Workflow steps' })).not.toBeInTheDocument()
  })

  it('lists the workflow inputs', async () => {
    render('?mode=visual')
    const inputs = await screen.findByRole('list', { name: 'Workflow inputs' })
    expect(within(inputs).getByText('spec')).toBeInTheDocument()
    expect(within(inputs).getByText('with_skills')).toBeInTheDocument()
    await waitFor(() => expect(within(inputs).getAllByText('required').length).toBeGreaterThan(0))
  })
})

describe('workflow YAML', () => {
  it('finds a step’s id line', () => {
    const text = stringify(readableDefinition(fixtures.workflowAutomated.definition))
    const line = lineOfStep(text, 'clarify-gate')
    expect(line).not.toBeNull()
    expect(text.split('\n')[line! - 1]).toMatch(/id: clarify-gate$/)
    expect(text).not.toMatch(/: null$/m)
  })
})
