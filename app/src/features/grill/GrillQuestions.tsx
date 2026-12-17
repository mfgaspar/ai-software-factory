import { useId, useRef, useState } from 'react'
import { Badge, Button, Checkbox, Field, Input, RadioGroup, RadioGroupItem, Textarea } from '@/ui'
import { MarkdownContent, MarkdownInlineContent } from '@/ui/MarkdownContent'

interface QuestionOption {
  label: string
  description?: string
  recommended?: boolean
}

interface QuestionBase {
  question: string
}

export type GrillQuestion =
  | (QuestionBase & { type: 'confirm' })
  | (QuestionBase & { type: 'single_select'; options: QuestionOption[] })
  | (QuestionBase & {
      type: 'multi_select'
      options: QuestionOption[]
      min_selections: number
      max_selections: number
    })
  | (QuestionBase & {
      type: 'number'
      minimum?: number
      maximum?: number
      step?: number
      integer?: boolean
      unit?: string
    })
  | (QuestionBase & {
      type: 'date'
      minimum?: string
      maximum?: string
      with_time?: boolean
    })
  | (QuestionBase & {
      type: 'rating'
      minimum: number
      maximum: number
      minimum_label?: string
      maximum_label?: string
    })
  | (QuestionBase & {
      type: 'rank'
      options: QuestionOption[]
    })
  | (QuestionBase & { type: 'text'; format: 'text' | 'code' })

export type GrillMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'question'; question: GrillQuestion }

const QUESTION_BLOCK = /```grill-question\s*\r?\n([\s\S]*?)\r?\n```/gi

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function boundedString(value: unknown, maximum: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum
}

function readOptions(value: unknown, maximum = 4): QuestionOption[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > maximum) return null
  const options: QuestionOption[] = []
  for (const item of value) {
    if (!isRecord(item) || !boundedString(item.label, 120)) return null
    if (item.description !== undefined && !boundedString(item.description, 300)) return null
    if (item.recommended !== undefined && typeof item.recommended !== 'boolean') return null
    options.push({
      label: item.label.trim(),
      ...(typeof item.description === 'string' ? { description: item.description.trim() } : {}),
      ...(typeof item.recommended === 'boolean' ? { recommended: item.recommended } : {}),
    })
  }
  return new Set(options.map((option) => option.label)).size === options.length ? options : null
}

function plainQuestion(text: string): GrillQuestion {
  const choice = /^(.*?)\s*,\s+or\s+(.+?)\?$/i.exec(text)
  if (choice) {
    const cleanOption = (value: string) =>
      value
        .trim()
        .replace(/^(?:should|would|could|can|do|does|did|will)\s+(?:the\s+)?(?:users?|we|you)\s+/i, '')
        .replace(/[?.!]+$/, '')
        .replace(/^./, (first) => first.toUpperCase())
    const options = [cleanOption(choice[1]), cleanOption(choice[2])]
    if (options.every(Boolean) && new Set(options).size === options.length) {
      return {
        type: 'single_select',
        question: text,
        options: options.map((label) => ({ label })),
      }
    }
  }
  return { type: 'text', question: text, format: 'text' }
}

function plainLabel(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(`+)(.*?)\1/g, '$2')
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/([*_])([^*_]+)\1/g, '$2')
}

function optionalNumber(value: unknown): number | undefined | null {
  if (value === undefined) return undefined
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function parseQuestion(value: unknown): GrillQuestion | null {
  if (!isRecord(value) || !boundedString(value.question, 1000)) return null
  const question = value.question.trim()

  if (value.type === 'confirm') return { type: 'confirm', question }

  if (value.type === 'single_select' || value.type === 'multi_select' || value.type === 'rank') {
    // The skill asks for 2–4 (rank 2–6); a few more is still a usable card, so don't drop it.
    const options = readOptions(value.options, value.type === 'rank' ? 8 : 6)
    if (!options || options.filter((option) => option.recommended).length > 1) return null
    if (value.type === 'single_select') return { type: value.type, question, options }
    if (value.type === 'rank') return { type: value.type, question, options }
    const minimum = optionalNumber(value.min_selections)
    const maximum = optionalNumber(value.max_selections)
    const minSelections = minimum ?? 1
    const maxSelections = maximum ?? options.length
    if (
      minimum === null ||
      maximum === null ||
      !Number.isInteger(minSelections) ||
      !Number.isInteger(maxSelections) ||
      minSelections < 1 ||
      maxSelections < minSelections ||
      maxSelections > options.length
    ) return null
    return {
      type: value.type,
      question,
      options,
      min_selections: minSelections,
      max_selections: maxSelections,
    }
  }

  if (value.type === 'number') {
    const minimum = optionalNumber(value.minimum)
    const maximum = optionalNumber(value.maximum)
    const step = optionalNumber(value.step)
    if (
      minimum === null ||
      maximum === null ||
      step === null ||
      (minimum !== undefined && maximum !== undefined && minimum > maximum) ||
      (step !== undefined && step <= 0) ||
      (value.integer !== undefined && typeof value.integer !== 'boolean') ||
      (value.unit !== undefined && !boundedString(value.unit, 40))
    ) return null
    return {
      type: value.type,
      question,
      ...(minimum !== undefined ? { minimum } : {}),
      ...(maximum !== undefined ? { maximum } : {}),
      ...(step !== undefined ? { step } : {}),
      ...(typeof value.integer === 'boolean' ? { integer: value.integer } : {}),
      ...(typeof value.unit === 'string' ? { unit: value.unit.trim() } : {}),
    }
  }

  if (value.type === 'date') {
    if (
      (value.minimum !== undefined && !boundedString(value.minimum, 40)) ||
      (value.maximum !== undefined && !boundedString(value.maximum, 40)) ||
      (value.with_time !== undefined && typeof value.with_time !== 'boolean')
    ) return null
    return {
      type: value.type,
      question,
      ...(typeof value.minimum === 'string' ? { minimum: value.minimum } : {}),
      ...(typeof value.maximum === 'string' ? { maximum: value.maximum } : {}),
      ...(typeof value.with_time === 'boolean' ? { with_time: value.with_time } : {}),
    }
  }

  if (value.type === 'rating') {
    const minimum = optionalNumber(value.minimum)
    const maximum = optionalNumber(value.maximum)
    if (
      minimum === undefined ||
      minimum === null ||
      maximum === undefined ||
      maximum === null ||
      !Number.isInteger(minimum) ||
      !Number.isInteger(maximum) ||
      minimum >= maximum ||
      maximum - minimum > 10 ||
      (value.minimum_label !== undefined && !boundedString(value.minimum_label, 60)) ||
      (value.maximum_label !== undefined && !boundedString(value.maximum_label, 60))
    ) return null
    return {
      type: value.type,
      question,
      minimum,
      maximum,
      ...(typeof value.minimum_label === 'string' ? { minimum_label: value.minimum_label.trim() } : {}),
      ...(typeof value.maximum_label === 'string' ? { maximum_label: value.maximum_label.trim() } : {}),
    }
  }

  if (value.type === 'text' && (value.format === undefined || value.format === 'text' || value.format === 'code')) {
    return { type: value.type, question, format: value.format ?? 'text' }
  }

  return null
}

export function parseGrillMessage(text: string): {
  parts: GrillMessagePart[]
  invalidQuestionCount: number
} {
  const parts: GrillMessagePart[] = []
  let invalidQuestionCount = 0
  let previousEnd = 0

  for (const match of text.matchAll(QUESTION_BLOCK)) {
    const index = match.index ?? 0
    const before = text.slice(previousEnd, index).trim()
    if (before) parts.push({ kind: 'text', text: before })

    try {
      const question = parseQuestion(JSON.parse(match[1]))
      if (question) parts.push({ kind: 'question', question })
      else invalidQuestionCount++
    } catch {
      invalidQuestionCount++
    }
    previousEnd = index + match[0].length
  }

  const after = text.slice(previousEnd).trim()
  if (after) parts.push({ kind: 'text', text: after })
  if (parts.length === 0 && invalidQuestionCount === 0 && text.trim()) {
    parts.push({ kind: 'text', text: text.trim() })
  }

  if (!parts.some((part) => part.kind === 'question')) {
    const last = parts.at(-1)
    if (last?.kind === 'text') {
      const paragraphs = last.text.split(/\n\s*\n/)
      const candidate = paragraphs.at(-1)?.trim()
      if (
        candidate &&
        candidate.length <= 1000 &&
        !candidate.includes('```') &&
        /\?\s*(?:["'’”)\]]+)?$/.test(candidate)
      ) {
        const context = paragraphs.slice(0, -1).join('\n\n').trim()
        const questions = candidate.match(/[^?]+\?(?:["'’”)\]]*)/g)?.map((item) => item.trim()) ?? []
        parts.splice(
          parts.length - 1,
          1,
          ...(context ? [{ kind: 'text' as const, text: context }] : []),
          ...questions.map((item) => ({ kind: 'question' as const, question: plainQuestion(item) })),
        )
      }
    }
  }

  return { parts, invalidQuestionCount }
}

export function GrillQuestionCard({
  question,
  disabled,
  onAnswer,
}: {
  question: GrillQuestion
  disabled: boolean
  onAnswer: (question: string, answer: string) => Promise<boolean>
}) {
  const id = useId()
  const [selected, setSelected] = useState<string[]>([])
  const [selectedSingle, setSelectedSingle] = useState('')
  const [notes, setNotes] = useState('')
  const [textValue, setTextValue] = useState('')
  const [numberValue, setNumberValue] = useState('')
  const [dateValue, setDateValue] = useState('')
  const [ratingValue, setRatingValue] = useState<number | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [sending, setSending] = useState(false)
  const sendInProgress = useRef(false)
  const [ranked, setRanked] = useState(() =>
    question.type === 'rank' ? question.options.map((option) => option.label) : [],
  )

  const cardDisabled = disabled || submitted || sending
  const send = async (answer: string) => {
    if (cardDisabled || sendInProgress.current) return
    sendInProgress.current = true
    setSending(true)
    try {
      if (await onAnswer(question.question, answer)) setSubmitted(true)
    } finally {
      sendInProgress.current = false
      setSending(false)
    }
  }

  const toggleOption = (label: string, maxSelections: number) => {
    setSelected((current) => {
      if (current.includes(label)) return current.filter((item) => item !== label)
      return current.length < maxSelections ? [...current, label] : current
    })
  }

  const withNotes = (answer: string) => {
    const additionalNotes = notes.trim()
    return additionalNotes ? `${answer}\nAdditional notes: ${additionalNotes}` : answer
  }

  const moveRank = (index: number, direction: -1 | 1) => {
    setRanked((current) => {
      const next = [...current]
      const destination = index + direction
      if (destination < 0 || destination >= next.length) return current
      ;[next[index], next[destination]] = [next[destination], next[index]]
      return next
    })
  }

  const numberValid = question.type === 'number' &&
    numberValue.trim() !== '' &&
    Number.isFinite(Number(numberValue)) &&
    (question.minimum === undefined || Number(numberValue) >= question.minimum) &&
    (question.maximum === undefined || Number(numberValue) <= question.maximum) &&
    (!question.integer || Number.isInteger(Number(numberValue)))

  return (
    <section
      role="group"
      aria-label={`Agent question: ${plainLabel(question.question)}`}
      className="flex flex-col gap-3 rounded-sm border border-line bg-paper p-3"
    >
      <div>
        <MarkdownContent
          text={question.question}
          className="space-y-0 [&_p]:font-semibold"
        />
      </div>

      {question.type === 'confirm' && (
        <div className="grid gap-2 sm:grid-cols-3">
          {['Yes', 'No', 'Not sure'].map((answer) => (
            <Button key={answer} variant="tertiary" fullWidth disabled={cardDisabled} onClick={() => send(answer)}>
              {answer}
            </Button>
          ))}
        </div>
      )}

      {question.type === 'single_select' && (
        <div className="flex flex-col gap-3">
          <RadioGroup
            value={selectedSingle}
            disabled={cardDisabled}
            aria-label={`Options for ${plainLabel(question.question)}`}
            onValueChange={setSelectedSingle}
            className="gap-1"
          >
            {question.options.map((option, index) => (
              <div
                key={option.label}
                className="flex flex-col gap-1 rounded-control border border-control-edge bg-card p-2"
              >
                <RadioGroupItem
                  id={`${id}-single-${index}`}
                  value={option.label}
                  aria-describedby={option.description ? `${id}-single-${index}-description` : undefined}
                  label={(
                    <span className="flex flex-wrap items-center gap-2">
                      <MarkdownInlineContent text={option.label} />
                      {option.recommended && (
                        <Badge variant="attention" className="text-xs">Recommended</Badge>
                      )}
                    </span>
                  )}
                />
                {option.description && (
                  <div id={`${id}-single-${index}-description`} className="pl-7">
                    <MarkdownContent
                      text={option.description}
                      className="space-y-1 [&_p]:text-xs [&_p]:text-muted"
                    />
                  </div>
                )}
              </div>
            ))}
          </RadioGroup>
          <Field label="Additional notes / override">
            <Textarea
              aria-label="Additional notes / override"
              rows={2}
              placeholder="Add context or an alternative…"
              value={notes}
              disabled={cardDisabled}
              onChange={(event) => setNotes(event.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            size="sm"
            disabled={cardDisabled || !selectedSingle}
            onClick={() => send(withNotes(selectedSingle))}
          >
            Send answer
          </Button>
        </div>
      )}

      {question.type === 'multi_select' && (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-col gap-2">
            {question.options.map((option, index) => (
              <li
                key={option.label}
                className="flex flex-col gap-1 rounded-control border border-control-edge bg-card p-2"
              >
                <div className="flex items-start gap-2">
                  <Checkbox
                    id={`${id}-multi-${index}`}
                    aria-label={plainLabel(option.label)}
                    aria-describedby={option.description ? `${id}-multi-${index}-description` : undefined}
                    checked={selected.includes(option.label)}
                    disabled={
                      cardDisabled ||
                      (!selected.includes(option.label) && selected.length >= question.max_selections)
                    }
                    onCheckedChange={() => toggleOption(option.label, question.max_selections)}
                    className={option.recommended ? 'border-line-strong' : undefined}
                  />
                  <label
                    htmlFor={`${id}-multi-${index}`}
                    className="flex min-w-0 flex-wrap items-center gap-2 text-sm"
                  >
                    <MarkdownInlineContent text={option.label} />
                    {option.recommended && (
                      <Badge variant="attention" className="text-xs">Recommended</Badge>
                    )}
                  </label>
                </div>
                {option.description && (
                  <div id={`${id}-multi-${index}-description`} className="pl-7">
                    <MarkdownContent
                      text={option.description}
                      className="space-y-1 [&_p]:text-xs [&_p]:text-muted"
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Field label="Additional notes / override">
            <Textarea
              aria-label="Additional notes / override"
              rows={2}
              placeholder="Add context or an alternative…"
              value={notes}
              disabled={cardDisabled}
              onChange={(event) => setNotes(event.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            size="sm"
            disabled={cardDisabled || selected.length < question.min_selections}
            onClick={() => send(withNotes(selected.join(', ')))}
          >
            Send answer
          </Button>
        </div>
      )}

      {question.type === 'number' && (
        <Field
          id={`${id}-number`}
          label={(
            <MarkdownInlineContent
              text={question.unit ? `${question.question} (${question.unit})` : question.question}
            />
          )}
        >
          <Input
            id={`${id}-number`}
            type="number"
            aria-label={plainLabel(question.question)}
            min={question.minimum}
            max={question.maximum}
            step={question.step ?? (question.integer ? 1 : 'any')}
            value={numberValue}
            disabled={cardDisabled}
            onChange={(event) => setNumberValue(event.target.value)}
          />
          <Button
            variant="primary"
            size="sm"
            disabled={cardDisabled || !numberValid}
            onClick={() => send(`${numberValue}${question.unit ? ` ${question.unit}` : ''}`)}
          >
            Send answer
          </Button>
        </Field>
      )}

      {question.type === 'date' && (
        <Field id={`${id}-date`} label={<MarkdownInlineContent text={question.question} />}>
          <Input
            id={`${id}-date`}
            type={question.with_time ? 'datetime-local' : 'date'}
            aria-label={plainLabel(question.question)}
            min={question.minimum}
            max={question.maximum}
            value={dateValue}
            disabled={cardDisabled}
            onChange={(event) => setDateValue(event.target.value)}
          />
          <Button
            variant="primary"
            size="sm"
            disabled={cardDisabled || !dateValue}
            onClick={() => send(dateValue)}
          >
            Send answer
          </Button>
        </Field>
      )}

      {question.type === 'rating' && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Rating">
            {Array.from(
              { length: question.maximum - question.minimum + 1 },
              (_, index) => question.minimum + index,
            ).map((value) => (
              <Button
                key={value}
                variant="tertiary"
                size="md"
                disabled={cardDisabled}
                aria-label={`Rate ${value}`}
                onClick={() => {
                  setRatingValue(value)
                  send(String(value))
                }}
              >
                {value}
              </Button>
            ))}
          </div>
          {(question.minimum_label || question.maximum_label) && (
            <div className="flex justify-between gap-3 text-xs text-muted">
              <span>{question.minimum_label}</span>
              <span>{question.maximum_label}</span>
            </div>
          )}
          {ratingValue !== null && <span className="sr-only">Selected rating {ratingValue}</span>}
        </div>
      )}

      {question.type === 'rank' && (
        <ol className="flex flex-col gap-2">
          {ranked.map((label, index) => (
            <li key={label} className="flex items-center gap-2 rounded-sm border border-line bg-card p-2">
              <span className="min-w-6 font-mono text-xs text-muted">{index + 1}.</span>
              <span className="min-w-0 flex-1 text-sm">
                <MarkdownInlineContent text={label} />
              </span>
              <Button
                variant="tertiary"
                size="sm"
                disabled={cardDisabled || index === 0}
                aria-label={`Move ${label} up`}
                onClick={() => moveRank(index, -1)}
              >
                Up
              </Button>
              <Button
                variant="tertiary"
                size="sm"
                disabled={cardDisabled || index === ranked.length - 1}
                aria-label={`Move ${label} down`}
                onClick={() => moveRank(index, 1)}
              >
                Down
              </Button>
            </li>
          ))}
          <li>
            <Button
              variant="primary"
              size="sm"
              disabled={cardDisabled}
              onClick={() => send(ranked.join(' > '))}
            >
              Send ranking
            </Button>
          </li>
        </ol>
      )}

      {question.type === 'text' && (
        <Field
          label="Your answer"
          hint={question.format === 'code' ? 'Share code or an example.' : undefined}
        >
          <Textarea
            aria-label="Your answer"
            rows={3}
            placeholder={question.format === 'code' ? 'Share code or an example…' : 'Write your answer…'}
            value={textValue}
            disabled={cardDisabled}
            onChange={(event) => setTextValue(event.target.value)}
          />
          <Button
            variant="primary"
            size="sm"
            disabled={cardDisabled || !textValue.trim()}
            onClick={() => send(textValue.trim())}
          >
            Send answer
          </Button>
        </Field>
      )}
    </section>
  )
}
