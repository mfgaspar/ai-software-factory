import { Cross2Icon } from '@radix-ui/react-icons'
import { useState, type KeyboardEvent } from 'react'
import { cn } from '@/lib/cn'
import { controlVariants, useFieldControl } from '@/ui'

export interface ChipInputProps {
  value: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  /** What a chip is, for the remove buttons' labels ("Remove tag python"). */
  noun?: string
  disabled?: boolean
  id?: string
  'aria-label'?: string
}

/**
 * A text input that turns entries into chips: Enter or a comma adds, × (a button) removes,
 * Backspace in the empty input removes the last one. Duplicates are ignored. Picks up the id
 * and ARIA wiring of a surrounding <Field>.
 */
export function ChipInput({ value, onChange, placeholder, noun = 'item', disabled, id, ...rest }: ChipInputProps) {
  const [draft, setDraft] = useState('')
  const field = useFieldControl({ id })

  const add = (raw: string) => {
    const parts = raw
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    const next = [...value]
    for (const p of parts) if (!next.includes(p)) next.push(p)
    if (next.length !== value.length) onChange(next)
    setDraft('')
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault()
      add(draft)
    } else if (e.key === 'Backspace' && !draft && value.length) {
      onChange(value.slice(0, -1))
    }
  }

  return (
    <div
      className={cn(
        controlVariants(),
        'flex min-h-11 flex-wrap items-center gap-1.5 bg-card px-2 py-1.5 read-only:bg-card focus-within:border-ink',
        disabled && 'bg-paper-2 read-only:bg-paper-2',
      )}
    >
      {value.map((chip) => (
        <span
          key={chip}
          className="inline-flex items-center gap-1 rounded-sm bg-neutral-tint py-0.5 pr-0.5 pl-2 font-mono text-xs font-semibold"
        >
          {chip}
          <button
            type="button"
            disabled={disabled}
            aria-label={`Remove ${noun} ${chip}`}
            onClick={() => onChange(value.filter((c) => c !== chip))}
            className="inline-flex size-5 items-center justify-center rounded-sm text-muted transition-tone hover:bg-paper-2 hover:text-ink [&_svg]:size-3"
          >
            <Cross2Icon />
          </button>
        </span>
      ))}
      <input
        {...field}
        aria-label={rest['aria-label']}
        value={draft}
        disabled={disabled}
        placeholder={value.length ? undefined : placeholder}
        onChange={(e) => {
          const v = e.target.value
          if (v.includes(',')) add(v)
          else setDraft(v)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => draft.trim() && add(draft)}
        className="min-w-[8rem] flex-1 bg-transparent px-1 py-1 font-mono text-sm outline-none placeholder:text-muted"
      />
    </div>
  )
}
