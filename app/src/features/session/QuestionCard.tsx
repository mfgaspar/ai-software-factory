import { useId, useState } from 'react'
import type { AnswerCardBody, SessionItem } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Button, Checkbox, Input, RadioGroup, RadioGroupItem, Textarea, Tip } from '@/ui'

type Question = Extract<SessionItem, { kind: 'question' }>

export interface CanAnswer {
  allowed: boolean
  reason: string | null
}

const Recommended = () => <Badge variant="info">recommended</Badge>

/** One question Compose asks: pick one, pick any, or write. Answered or obsolete cards are read-only. */
export function QuestionCard({
  item,
  onAnswer,
  canAnswer,
  pending = false,
}: {
  item: Question
  onAnswer: (body: AnswerCardBody) => void
  canAnswer: CanAnswer
  /** The answer is on its way: the card is closed to a second click. */
  pending?: boolean
}) {
  const { select, prompt, details, options, recommended, allow_other, answer, obsolete, source } = item.payload
  const uid = useId()
  // Start from the recommendation: a pick-one card takes its first recommended option only.
  const [values, setValues] = useState<string[]>(() => {
    const seeded = recommended.filter((r) => options.includes(r))
    return select === 'single' ? seeded.slice(0, 1) : seeded
  })
  const [other, setOther] = useState('')
  const [text, setText] = useState('')

  const locked = obsolete || answer !== null
  const disabled = locked || pending || !canAnswer.allowed
  const otherText = other.trim()
  const ready =
    select === 'text' ? text.trim() !== '' : select === 'single' ? values.length === 1 || otherText !== '' : values.length > 0 || otherText !== ''

  const submit = () => {
    if (select === 'text') return onAnswer({ values: [], other: text.trim() })
    // One answer only: a written "Other" replaces the picked option.
    const picked = select === 'single' && otherText ? [] : values
    onAnswer(otherText ? { values: picked, other: otherText } : { values: picked })
  }

  const toggle = (option: string, on: boolean) =>
    setValues((v) => (on ? [...v, option] : v.filter((x) => x !== option)))

  const answered = answer ? [...answer.values, ...(answer.other ? [answer.other] : [])] : []

  return (
    <section
      aria-labelledby={`${uid}-prompt`}
      className={cn('flex flex-col gap-3 rounded-control border border-line-strong bg-card p-4', obsolete && 'opacity-70')}
    >
      <div className="flex items-center gap-2 text-xs text-muted">
        <span>{source === 'fidelity' ? 'Consolidation asks' : `Question · ${select === 'multiple' ? 'pick any' : select === 'single' ? 'pick one' : 'answer in words'}`}</span>
        {obsolete && <Badge variant="neutral">No longer needed</Badge>}
      </div>
      <p id={`${uid}-prompt`} className={cn('font-mono text-sm font-bold', obsolete && 'line-through')}>
        {prompt}
      </p>
      {details.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-muted">
          {details.map((d) => (
            <li key={d}>{d}</li>
          ))}
        </ul>
      )}

      {answer ? (
        <div className="flex flex-col gap-1">
          <ul className="flex flex-col gap-1 font-mono text-sm">
            {answered.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p className="text-xs text-muted">{`Answered by ${answer.by}`}</p>
        </div>
      ) : (
        <>
          {select === 'text' && (
            <Textarea
              aria-labelledby={`${uid}-prompt`}
              value={text}
              disabled={disabled}
              onChange={(e) => setText(e.target.value)}
            />
          )}
          {select === 'single' && (
            <RadioGroup
              aria-labelledby={`${uid}-prompt`}
              value={otherText ? '' : (values[0] ?? '')}
              disabled={disabled}
              onValueChange={(v) => {
                setValues([v])
                setOther('')
              }}
            >
              {options.map((o) => (
                <RadioGroupItem
                  key={o}
                  value={o}
                  label={
                    <span className="inline-flex items-center gap-2">
                      {o}
                      {recommended.includes(o) && <Recommended />}
                    </span>
                  }
                />
              ))}
            </RadioGroup>
          )}
          {select === 'multiple' && (
            <div role="group" aria-labelledby={`${uid}-prompt`} className="flex flex-col gap-2">
              {options.map((o, i) => (
                <div key={o} className="flex items-center gap-3">
                  <Checkbox
                    id={`${uid}-o${i}`}
                    checked={values.includes(o)}
                    disabled={disabled}
                    onCheckedChange={(c) => toggle(o, c === true)}
                  />
                  <label htmlFor={`${uid}-o${i}`} className="inline-flex items-center gap-2 font-mono text-sm">
                    {o}
                    {recommended.includes(o) && <Recommended />}
                  </label>
                </div>
              ))}
            </div>
          )}
          {select !== 'text' && allow_other && (
            <Input
              aria-label="Other…"
              placeholder="Other…"
              value={other}
              disabled={disabled}
              onChange={(e) => setOther(e.target.value)}
            />
          )}
          {!locked && (
            <div className="flex flex-wrap items-center gap-3">
              <Tip content={canAnswer.allowed ? undefined : canAnswer.reason}>
                <Button disabled={disabled || !ready} onClick={submit}>
                  Answer
                </Button>
              </Tip>
              {!canAnswer.allowed && canAnswer.reason && <span className="text-xs text-muted">{canAnswer.reason}</span>}
            </div>
          )}
        </>
      )}
    </section>
  )
}
