import { CalendarIcon } from '@radix-ui/react-icons'
import { useRef, useState, type FormEvent } from 'react'
import { cn } from '@/lib/cn'
import {
  Button,
  Field,
  IconButton,
  Input,
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/ui'
import { todayString, useDateRange, type RangePreset } from './dateRange'

/** Preset date ranges and a custom range (a popover with two dates), kept in the URL. */
export function DateRangeSelect({ compact = false }: { compact?: boolean }) {
  const range = useDateRange()
  const [open, setOpen] = useState(false)
  const pendingCustom = useRef(false)

  const onValue = (v: string) => {
    if (v === 'custom') {
      pendingCustom.current = true
      return
    }
    range.setPreset(v as Exclude<RangePreset, 'custom'>)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <div className={cn('flex items-center gap-1', compact ? 'min-w-0' : 'shrink-0')}>
          <Select value={range.preset} onValueChange={onValue}>
            <SelectTrigger
              aria-label="Date range"
              className={cn('min-h-8 w-auto gap-1.5 px-3 pointer-coarse:min-h-11 py-1.5 text-xs font-semibold', compact ? 'min-w-0 max-w-40' : 'max-w-56')}
            >
              <CalendarIcon className="size-4 shrink-0" aria-hidden />
              <span className="min-w-0 truncate">
                <SelectValue>{range.label}</SelectValue>
              </span>
            </SelectTrigger>
            <SelectContent
              align="end"
              onCloseAutoFocus={(e) => {
                // Selecting "Custom range…" opens the popover; keep focus from bouncing back
                // to the trigger, which would dismiss it straight away.
                if (pendingCustom.current) {
                  e.preventDefault()
                  pendingCustom.current = false
                  setOpen(true)
                }
              }}
            >
              <SelectItem value="7d">Last 7 days</SelectItem>
              <SelectItem value="30d">Last 30 days</SelectItem>
              <SelectItem value="all">All time</SelectItem>
              <SelectItem value="custom">Custom range…</SelectItem>
            </SelectContent>
          </Select>
          {range.preset === 'custom' && (
            <IconButton aria-label="Edit date range" size="sm" variant="ghost" onClick={() => setOpen(true)}>
              <CalendarIcon />
            </IconButton>
          )}
        </div>
      </PopoverAnchor>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))]">
        <CustomRangeForm
          key={`${range.sinceDate}-${range.untilDate}-${open}`}
          since={range.sinceDate}
          until={range.untilDate}
          onApply={(s, u) => {
            range.setCustom(s, u)
            setOpen(false)
          }}
        />
      </PopoverContent>
    </Popover>
  )
}

function CustomRangeForm({
  since,
  until,
  onApply,
}: {
  since?: string
  until?: string
  onApply: (since: string, until?: string) => void
}) {
  const today = todayString()
  const [from, setFrom] = useState(since ?? '')
  const [to, setTo] = useState(until ?? today)
  const [error, setError] = useState<string | null>(null)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!from) return setError('Pick the first day')
    onApply(from, to || undefined)
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4" aria-label="Custom date range">
      <Field label="From" error={error ?? undefined} required>
        <Input type="date" value={from} max={today} onChange={(e) => (setFrom(e.target.value), setError(null))} />
      </Field>
      <Field label="To" hint="Included in the range">
        <Input type="date" value={to} max={today} onChange={(e) => setTo(e.target.value)} />
      </Field>
      <div className="flex justify-end gap-2">
        <PopoverClose asChild>
          <Button variant="ghost" size="sm">
            Cancel
          </Button>
        </PopoverClose>
        <Button type="submit" variant="primary" size="sm">
          Apply
        </Button>
      </div>
    </form>
  )
}
