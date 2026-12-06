import { useEffect, useState } from 'react'
import { useCan } from '@/api/access'
import { useAnswerClarity, useClarityQuestions } from '@/api/queries'
import type { ClarityQuestion } from '@/api/types'
import { Badge, Button, Input, RadioGroup, RadioGroupItem, Skeleton, Tip } from '@/ui'
import { MarkdownContent } from '@/ui/MarkdownContent'

function optionsOf(question: ClarityQuestion): string[] {
  if (question.options.length) return question.options
  return question.kind === 'approval' ? ['approve', 'reject'] : []
}

/** Group Clarity's pending questions for one staged submission, with an answered transcript. */
export function ClarityQuestionGroup({
  repo,
  onSelectFreeTextQuestion,
  showAnswered = true,
}: {
  repo: string
  onSelectFreeTextQuestion: (question: ClarityQuestion | null) => void
  /** List the answered questions too (off for a brainstorm cleared by a reset). */
  showAnswered?: boolean
}) {
  const { can, me } = useCan()
  const query = useClarityQuestions(repo, { includeAnswered: true })
  const answer = useAnswerClarity(repo)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const questions = query.data ?? []
  const pending = questions.filter((question) => !question.obsolete && question.answer == null)
  const answered = showAnswered
    ? questions.filter((question) => !question.obsolete && question.answer != null)
    : []
  const selected = pending.find((question) => question.id === selectedId && question.free_text) ?? null
  const work = can('work', repo)

  useEffect(() => {
    onSelectFreeTextQuestion(selected)
  }, [onSelectFreeTextQuestion, selected])

  const filled = Object.fromEntries(
    Object.entries(answers).filter(
      ([id, value]) => value.trim() && pending.some((question) => question.id === id),
    ),
  )
  const count = Object.keys(filled).length

  if (query.isPending) return <Skeleton className="h-24" />
  if (query.isError) {
    return <p role="alert" className="font-mono text-sm text-critical-ink">Can’t load Fidelity questions.</p>
  }
  if (!pending.length && !answered.length) return null

  return (
    <div className="flex flex-col gap-5">
      {pending.length > 0 && (
        <section aria-labelledby="clarity-question-group" className="flex flex-col gap-3">
          <h3 id="clarity-question-group" className="font-mono text-xs font-semibold tracking-wider uppercase">
            Questions ({pending.length})
          </h3>
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              if (!count) return
              answer.mutate(
                { answers: filled, by: me?.name ?? '', resume: true },
                {
                  onSuccess: () => {
                    setAnswers({})
                    setSelectedId(null)
                  },
                },
              )
            }}
          >
            {pending.map((question) => {
              const isApproval = question.kind === 'approval'
              const permission = can(isApproval ? 'approve' : 'work', repo)
              const options = optionsOf(question)
              const value = answers[question.id] ?? ''
              const setValue = (next: string) => setAnswers((current) => ({ ...current, [question.id]: next }))
              const isSelected = selectedId === question.id
              return (
                <fieldset
                  key={question.id}
                  aria-label={`Question ${question.id}`}
                  className="flex flex-col gap-3 rounded-sm border border-line p-3"
                >
                  <legend className="sr-only">{question.question}</legend>
                  <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                    <span className="font-bold">{question.id}</span>
                    <Badge variant={isApproval ? 'attention' : 'outline'}>{question.kind}</Badge>
                    {question.document && <span className="text-muted">{question.document}</span>}
                    {isApproval && question.approver && (
                      <span className="ml-auto text-muted">Approver: {question.approver}</span>
                    )}
                  </div>
                  <MarkdownContent text={question.question} />
                  {question.details && question.details.length > 0 && (
                    <ul className="flex flex-col gap-1 border-l-2 border-line pl-3 text-xs text-muted">
                      {question.details.map((detail, index) => (
                        <li key={`${question.id}-detail-${index}`}>
                          <MarkdownContent text={detail} className="text-xs text-muted" />
                        </li>
                      ))}
                    </ul>
                  )}
                  <Tip content={permission.allowed ? undefined : permission.reason}>
                    <div className="flex flex-col gap-2">
                      {options.length > 0 && (
                        <RadioGroup
                          aria-label={`Answer to ${question.id}`}
                          value={options.includes(value) ? value : ''}
                          onValueChange={setValue}
                          disabled={!permission.allowed}
                        >
                          {options.map((option) => (
                            <RadioGroupItem
                              key={option}
                              value={option}
                              label={option}
                              description={option === question.recommended ? 'Recommended' : undefined}
                            />
                          ))}
                        </RadioGroup>
                      )}
                      {question.free_text && !isApproval && (
                        <Input
                          aria-label={options.length ? `Or your own answer to ${question.id}` : `Answer to ${question.id}`}
                          placeholder={options.length ? 'Or type your own answer' : 'Your answer'}
                          value={options.includes(value) ? '' : value}
                          onChange={(event) => setValue(event.target.value)}
                          disabled={!permission.allowed}
                        />
                      )}
                      {question.free_text && !isApproval && (
                        <Button
                          type="button"
                          size="sm"
                          variant={isSelected ? 'secondary' : 'ghost'}
                          aria-pressed={isSelected}
                          disabled={!permission.allowed}
                          onClick={() => setSelectedId((current) => (current === question.id ? null : question.id))}
                        >
                          {isSelected ? `Selected for chat: ${question.id}` : `Answer in chat: ${question.id}`}
                        </Button>
                      )}
                    </div>
                  </Tip>
                </fieldset>
              )
            })}
            <div>
              <Tip content={work.allowed ? (count ? undefined : 'Answer at least one question') : work.reason}>
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  disabled={!work.allowed || !count}
                  loading={answer.isPending}
                >
                  Submit answers{count ? ` (${count})` : ''}
                </Button>
              </Tip>
            </div>
          </form>
        </section>
      )}
      {answered.length > 0 && (
        <section aria-labelledby="clarity-answered-questions" className="flex flex-col gap-3">
          <h3
            id="clarity-answered-questions"
            className="font-mono text-xs font-semibold tracking-wider uppercase"
          >
            Answered questions
          </h3>
          <div className="flex flex-col gap-3">
            {answered.map((question) => (
              <div
                key={question.id}
                role="group"
                aria-label={`Answered ${question.id}`}
                className="flex flex-col gap-2 rounded-sm border border-line bg-paper p-3"
              >
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  <span className="font-bold">{question.id}</span>
                  <Badge variant="neutral">{question.kind}</Badge>
                  {question.document && <span className="text-muted">{question.document}</span>}
                  <Badge variant="positive">Answered</Badge>
                </div>
                <MarkdownContent text={question.question} />
                {question.details?.map((detail, index) => (
                  <MarkdownContent
                    key={`${question.id}-detail-${index}`}
                    text={detail}
                    className="text-xs text-muted"
                  />
                ))}
                <div className="border-l-2 border-line-strong pl-3">
                  <MarkdownContent text={question.answer ?? ''} />
                  {(question.answered_by || question.answered_at) && (
                    <p className="mt-1 font-mono text-xs text-muted">
                      {question.answered_by ? `Answered by ${question.answered_by}` : ''}
                      {question.answered_by && question.answered_at ? ' · ' : ''}
                      {question.answered_at ? new Date(question.answered_at).toLocaleString() : ''}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
