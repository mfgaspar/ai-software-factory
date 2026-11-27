import { ArrowDownIcon } from '@radix-ui/react-icons'
import { motion, useReducedMotion } from 'motion/react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type TerminalLineKind = 'message' | 'tool' | 'result' | 'error' | 'system'

export interface TerminalLine {
  /** Stable key (event id). Falls back to the index. */
  id?: string | number
  kind: TerminalLineKind
  text: string
  /** Optional timestamp label, e.g. "12:04:31". */
  time?: string
}

export interface TerminalProps {
  lines: TerminalLine[]
  /** Accessible name of the log. */
  label?: string
  /** Shows the LIVE · STREAMING indicator. */
  live?: boolean
  /** Text when there are no lines. */
  emptyText?: ReactNode
  /** Header slot (title, buttons) on the dark canvas. */
  header?: ReactNode
  className?: string
}

/* Each kind has its own colour AND a text tag, so meaning never rests on colour alone. */
const KIND: Record<TerminalLineKind, { tag: string; className: string }> = {
  message: { tag: 'msg', className: 'text-term-text' },
  tool: { tag: 'tool', className: 'text-term-tool' },
  result: { tag: 'out', className: 'text-term-result' },
  error: { tag: 'err', className: 'text-term-error' },
  system: { tag: 'sys', className: 'text-term-system' },
}

const STICK_THRESHOLD = 24

/**
 * Dark-canvas log view for streaming agent output. Follows the bottom as lines arrive unless the
 * person scrolled up; then a "Jump to latest" button brings them back.
 */
export function Terminal({ lines, label = 'Step log', live = false, emptyText = 'No output yet.', header, className }: TerminalProps) {
  const scroller = useRef<HTMLDivElement>(null)
  const [stuck, setStuck] = useState(true)
  const reduce = useReducedMotion()

  useLayoutEffect(() => {
    const el = scroller.current
    if (el && stuck) el.scrollTop = el.scrollHeight
  }, [lines, stuck])

  // When the person comes back to the bottom by hand, follow again.
  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    setStuck(el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD)
  }

  return (
    <div className={cn('relative flex min-h-0 flex-col overflow-hidden rounded-sm bg-canvas font-mono text-xs', className)}>
      {(header || live) && (
        <div className="flex min-h-10 items-center gap-3 border-b border-term-line px-3 text-term-system">
          <div className="min-w-0 flex-1">{header}</div>
          {live && (
            <span className="inline-flex items-center gap-2 font-semibold tracking-wider text-term-result uppercase">
              <motion.span
                aria-hidden
                className="size-1.5 rounded-[1px] bg-current"
                animate={reduce ? undefined : { opacity: [1, 0.25, 1] }}
                transition={reduce ? undefined : { duration: 1.4, repeat: Infinity, ease: 'easeInOut' }}
              />
              Live · Streaming
            </span>
          )}
        </div>
      )}
      <div
        ref={scroller}
        onScroll={onScroll}
        role="log"
        aria-label={label}
        aria-live={live ? 'polite' : 'off'}
        tabIndex={0}
        className="min-h-0 flex-1 overflow-auto px-3 py-2 leading-relaxed focus-visible:outline-offset-[-2px]"
      >
        {lines.length === 0 ? (
          <p className="text-term-system">{emptyText}</p>
        ) : (
          lines.map((line, i) => {
            const kind = KIND[line.kind]
            return (
              <div key={line.id ?? i} className={cn('grid grid-cols-[auto_2.5rem_1fr] gap-x-3', kind.className)} data-kind={line.kind}>
                <span className="text-term-system tabular-nums">{line.time ?? ''}</span>
                <span className="text-term-system select-none">{kind.tag}</span>
                <span className="break-words whitespace-pre-wrap">{line.text}</span>
              </div>
            )
          })
        )}
      </div>
      {!stuck && lines.length > 0 && (
        <button
          type="button"
          onClick={() => setStuck(true)}
          className="absolute right-3 bottom-3 inline-flex items-center gap-1.5 rounded-control border border-term-line bg-canvas px-2.5 py-1.5 font-semibold text-term-text transition-tone hover:border-term-system"
        >
          <ArrowDownIcon /> Jump to latest
        </button>
      )}
    </div>
  )
}
