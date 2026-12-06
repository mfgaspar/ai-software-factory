import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { SessionItem } from '@/api/types'
import { renderApp } from '@/test/render'
import { QuestionCard } from '../QuestionCard'

type Question = Extract<SessionItem, { kind: 'question' }>

function question(payload: Partial<Question['payload']> = {}, extra: Partial<Question> = {}): Question {
  return {
    id: 'itm_q',
    seq: 1,
    chapter: 1,
    at: '2026-12-06T09:00:00Z',
    by: null,
    run_id: null,
    kind: 'question',
    payload: {
      question_id: 'q1',
      source: 'brainstorming',
      select: 'single',
      prompt: 'Which database?',
      details: [],
      options: ['Postgres', 'SQLite', 'DynamoDB'],
      recommended: [],
      allow_other: false,
      required: true,
      answer: null,
      obsolete: false,
      ...payload,
    },
    ...extra,
  }
}
const ALLOWED = { allowed: true, reason: null }

function setup(item: Question, canAnswer: { allowed: boolean; reason: string | null } = ALLOWED) {
  const onAnswer = vi.fn()
  renderApp(<QuestionCard item={item} onAnswer={onAnswer} canAnswer={canAnswer} />)
  return { onAnswer, user: userEvent.setup() }
}

describe('QuestionCard', () => {
  it('single choice sends one value', async () => {
    const { onAnswer, user } = setup(question())
    await user.click(screen.getByRole('radio', { name: 'SQLite' }))
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: ['SQLite'] })
  })

  it('multiple choice sends all checked values', async () => {
    const { onAnswer, user } = setup(question({ select: 'multiple' }))
    await user.click(screen.getByRole('checkbox', { name: 'Postgres' }))
    await user.click(screen.getByRole('checkbox', { name: 'DynamoDB' }))
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: ['Postgres', 'DynamoDB'] })
  })

  it('preselects the recommended options and tags them', async () => {
    const { onAnswer, user } = setup(question({ recommended: ['Postgres'] }))
    expect(screen.getByText('recommended')).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /Postgres/ })).toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: ['Postgres'] })
  })

  it('a pick-one card with several recommended options starts on the first one only', async () => {
    const { onAnswer, user } = setup(question({ recommended: ['SQLite', 'Postgres'] }))
    expect(screen.getByRole('radio', { name: /SQLite/ })).toBeChecked()
    expect(screen.getByRole('radio', { name: /Postgres/ })).not.toBeChecked()
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: ['SQLite'] })
  })

  it('other text is sent as other', async () => {
    const { onAnswer, user } = setup(question({ allow_other: true, recommended: ['Postgres'] }))
    await user.type(screen.getByRole('textbox', { name: 'Other…' }), 'MariaDB')
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: [], other: 'MariaDB' })
  })

  it('a text question sends the words as other with no values', async () => {
    const { onAnswer, user } = setup(question({ select: 'text', options: [] }))
    await user.type(screen.getByRole('textbox', { name: 'Which database?' }), 'Whatever is cheapest')
    await user.click(screen.getByRole('button', { name: 'Answer' }))
    expect(onAnswer).toHaveBeenCalledWith({ values: [], other: 'Whatever is cheapest' })
  })

  it('answer is disabled until a choice is made', async () => {
    const { onAnswer, user } = setup(question())
    const button = screen.getByRole('button', { name: 'Answer' })
    expect(button).toBeDisabled()
    await user.click(screen.getByRole('radio', { name: 'SQLite' }))
    expect(button).toBeEnabled()
    expect(onAnswer).not.toHaveBeenCalled()
  })

  it('labels Fidelity Consolidation questions', () => {
    setup(question({ source: 'fidelity' }))
    expect(screen.getByText('Fidelity Consolidation asks')).toBeInTheDocument()
  })

  it('answered card shows who answered', () => {
    setup(
      question({ answer: { values: ['SQLite'], other: 'or similar', by: 'Ana', at: '2026-12-06T09:05:00Z' } }),
    )
    expect(screen.getByText('Answered by Ana')).toBeInTheDocument()
    expect(screen.getByText(/SQLite/)).toBeInTheDocument()
    expect(screen.getByText(/or similar/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
  })

  it('obsolete card cannot be answered', () => {
    setup(question({ obsolete: true }))
    expect(screen.getByText('No longer needed')).toBeInTheDocument()
    expect(screen.getByText('Which database?')).toHaveClass('line-through')
    expect(screen.queryByRole('button', { name: 'Answer' })).not.toBeInTheDocument()
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled())
  })

  it('approval card explains missing role', async () => {
    const { user } = setup(question({ kind: 'approval', approver: 'tech_lead' }), {
      allowed: false,
      reason: 'Approving needs the Tech lead role',
    })
    expect(screen.getByText('Approving needs the Tech lead role')).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'SQLite' }))
    expect(screen.getByRole('button', { name: 'Answer' })).toBeDisabled()
    screen.getByRole('button', { name: 'Answer' }).parentElement!.focus()
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Approving needs the Tech lead role')
  })
})
