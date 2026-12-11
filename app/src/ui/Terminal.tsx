import { ArrowDownIcon } from '@radix-ui/react-icons'
import { motion, useReducedMotion } from 'motion/react'
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { MarkdownContent } from './MarkdownContent'

export type TerminalLineKind =
  | 'message'
  | 'tool'
  | 'result'
  | 'error'
  | 'system'
  | 'thinking'
  | 'plan'
  | 'notice'
  | 'task'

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
  /** Optional feature-owned row renderer. Without it, rows use the default Terminal presentation. */
  renderLine?: (line: TerminalLine) => ReactNode
  /** Line kinds to render as full Markdown instead of literal text. */
  markdownKinds?: readonly TerminalLineKind[]
  className?: string
}

/*
 * Reads like a coding agent's feed: what the agent says is prose, what it does is a short quiet
 * line with a marker, errors and notes stand out. Each kind has a marker and a hidden word, so
 * meaning never rests on colour alone.
 */
const KIND: Record<TerminalLineKind, { mark: string; word: string; row: string; text: string }> = {
  message: { mark: '', word: 'Agent: ', row: 'py-1.5', text: 'font-sans text-sm leading-relaxed text-term-text' },
  tool: { mark: '›', word: 'Action: ', row: '', text: 'text-term-tool' },
  result: { mark: '↳', word: 'Result: ', row: '', text: 'text-term-result' },
  error: { mark: '!', word: 'Problem: ', row: 'py-1', text: 'font-sans text-sm font-semibold text-term-error' },
  system: { mark: '·', word: 'Step: ', row: 'pt-2', text: 'font-sans text-xs tracking-wide text-term-system' },
  thinking: { mark: '…', word: 'Reasoning: ', row: '', text: 'text-term-system italic' },
  plan: { mark: '☰', word: 'Plan: ', row: 'py-1', text: 'text-term-text' },
  notice: { mark: '!', word: 'Notice: ', row: '', text: 'text-term-tool' },
  task: { mark: '◆', word: 'Background task: ', row: '', text: 'text-term-tool' },
}

const STICK_THRESHOLD = 24

/**
 * Dark-canvas feed of what the agent says and does. Follows the bottom as lines arrive unless the
 * person scrolled up; then a "Jump to latest" button brings them back.
 */
export function Terminal({
  lines,
  label = 'Step log',
  live = false,
  emptyText = 'No output yet.',
  header,
  renderLine,
  markdownKinds,
  className,
}: TerminalProps) {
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
              Working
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
            const custom = renderLine?.(line)
            if (custom !== undefined) {
              return <Fragment key={line.id ?? i}>{custom}</Fragment>
            }
            const kind = KIND[line.kind]
            const isMarkdown = markdownKinds?.includes(line.kind) ?? false
            return (
              <div key={line.id ?? i} className={cn('grid grid-cols-[1rem_1fr_auto] gap-x-2', kind.row)} data-kind={line.kind}>
                <span aria-hidden className={cn('select-none', kind.text)}>{kind.mark}</span>
                {isMarkdown ? (
                  <div className="break-words">
                    <span className="sr-only">{kind.word}</span>
                    <MarkdownContent text={line.text} linkBehavior="text" className={kind.text} />
                  </div>
                ) : (
                  <span className={cn('break-words whitespace-pre-wrap', kind.text)}>
                    <span className="sr-only">{kind.word}</span>
                    {line.text}
                  </span>
                )}
                <span className="text-term-system/70 tabular-nums">{line.time ?? ''}</span>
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
