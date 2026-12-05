import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { describe, expect, it, vi } from 'vitest'
import type { ClarityQuestion } from '@/api/types'
import { DEMO_URL } from '@/test/msw/handlers'
import { server } from '@/test/msw/server'
import { renderApp } from '@/test/render'
import { ClarityQuestionGroup } from '../ClarityQuestionGroup'

const REPO = 'billing-engine-v2'
const questionsUrl = `${DEMO_URL}/repos/${REPO}/clarity/questions`
const question = (patch: Partial<ClarityQuestion> = {}): ClarityQuestion => ({
  id: 'Q-001',
  kind: 'gap',
  document: 'product/prd.md',
  question: 'Which **roles** should be available?',
  details: ['The PRD says *three* roles.'],
  options: ['Two', 'Three'],
  recommended: 'Three',
  free_text: true,
  approver: null,
  answer: null,
  ...patch,
})

function renderGroup(
  questions: ClarityQuestion[],
  onSelectFreeTextQuestion = vi.fn(),
  onSubmit = vi.fn(),
) {
  server.use(
    http.get(questionsUrl, ({ request }) => {
      expect(new URL(request.url).searchParams.get('include_answered')).toBe('true')
      return HttpResponse.json(questions)
    }),
    http.post(questionsUrl.replace('/questions', '/answers'), async ({ request }) => {
      onSubmit(await request.json())
      return HttpResponse.json({ recorded: [], resumed_run: null })
    }),
  )
  renderApp(
    <ClarityQuestionGroup repo={REPO} onSelectFreeTextQuestion={onSelectFreeTextQuestion} />,
    { path: '*', route: '/' },
  )
  return { onSelectFreeTextQuestion, onSubmit }
}

describe('ClarityQuestionGroup', () => {
  it('shows_fidelity_question_error_copy', async () => {
    server.use(http.get(questionsUrl, () => HttpResponse.json({ detail: 'unavailable' }, { status: 500 })))
    renderApp(
      <ClarityQuestionGroup repo={REPO} onSelectFreeTextQuestion={vi.fn()} />,
      { path: '*', route: '/' },
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Can’t load Fidelity questions.')
  })

  it('renders_pending_questions_as_markdown_cards', async () => {
    const onSelect = vi.fn()
    renderGroup(
      [
        question(),
        question({
          id: 'Q-002',
          kind: 'review',
          question: 'Confirm the **review**?',
          options: ['Confirm', 'Revise'],
          free_text: false,
          recommended: 'Confirm',
        }),
      ],
      onSelect,
    )

    expect(
      await screen.findByText((_, element) => element?.tagName === 'P' && element.textContent === 'Which roles should be available?'),
    ).toBeInTheDocument()
    expect(screen.getByText('roles').tagName).toBe('STRONG')
    expect(within(screen.getByRole('group', { name: 'Question Q-001' })).getByText('three').tagName).toBe('EM')
    expect(within(screen.getByRole('group', { name: 'Question Q-001' })).getByText('Recommended')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Questions (2)' })).toBeInTheDocument()
    expect(onSelect).toHaveBeenLastCalledWith(null)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Answer in chat: Q-001' }))
    expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'Q-001' }))
  })

  it('stages_grouped_answers_until_submit', async () => {
    const user = userEvent.setup()
    const { onSubmit } = renderGroup([
      question(),
      question({
        id: 'Q-002',
        kind: 'setup',
        question: 'Any other context?',
        options: [],
        recommended: null,
        free_text: true,
      }),
    ])

    await user.click(await screen.findByRole('radio', { name: 'Three' }))
    await user.type(screen.getByRole('textbox', { name: 'Answer to Q-002' }), 'Keep it simple')
    expect(onSubmit).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Submit answers (2)' }))
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1))
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        answers: { 'Q-001': 'Three', 'Q-002': 'Keep it simple' },
        resume: true,
      }),
    )
  })

  it('shows_answered_questions_read_only_and_hides_obsolete_questions', async () => {
    const user = userEvent.setup()
    renderGroup([
      question(),
      question({
        id: 'Q-002',
        question: 'Where should users start?',
        answer: 'At the dashboard',
        answered_by: 'Pat',
        answered_at: '2026-12-01T10:00:00Z',
      }),
      question({
        id: 'Q-003',
        question: 'Obsolete question',
        obsolete: true,
      }),
    ])

    const pending = await screen.findByRole('group', { name: 'Question Q-001' })
    expect(within(pending).getByRole('button', { name: 'Answer in chat: Q-001' })).toBeInTheDocument()
    expect(screen.getByText('Answered questions')).toBeInTheDocument()
    const answered = screen.getByRole('group', { name: 'Answered Q-002' })
    expect(within(answered).getByText('At the dashboard')).toBeInTheDocument()
    expect(within(answered).queryByRole('radio')).not.toBeInTheDocument()
    expect(within(answered).queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByText('Obsolete question')).not.toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Question Q-003' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Submit answers' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Answer in chat: Q-001' }))
  })
})
