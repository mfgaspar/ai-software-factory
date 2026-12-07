import { ArrowDownIcon } from '@radix-ui/react-icons'
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { HeaderState, SessionItem } from '@/api/types'
import { Button, Spinner } from '@/ui'
import { ActivityGroup, type ActivityItem } from './items/ActivityGroup'
import { ChapterDivider } from './items/ChapterDivider'
import { ClosingCard } from './items/ClosingCard'
import { MessageItem } from './items/MessageItem'
import { ReplyItem } from './items/ReplyItem'
import { isQuietRunStatus, RunStatusItem } from './items/RunStatusItem'

/** Within this many pixels of the bottom counts as "at the bottom". */
const STICK_PX = 48

export interface SessionThreadProps {
  repo: string
  items: SessionItem[]
  hasMore: boolean
  onLoadOlder: () => void
  /** Question and handoff cards. */
  renderCard: (item: Extract<SessionItem, { kind: 'question' | 'handoff' }>) => ReactNode
  onOpenDocument?: (path: string) => void
  renderClosingActions?: (item: Extract<SessionItem, { kind: 'closing' }>) => ReactNode
  /** A past session: no Cancel on queued messages, no Retry on failed runs. */
  readOnly?: boolean
  /** The live session's header state: with it, the thread shows when Compose is working on a reply. */
  state?: HeaderState
}

/** What the person is waiting for: set from their message until the agent's reply shows up. */
export function awaitingReply(items: SessionItem[], state: HeaderState | undefined): string | null {
  if (!state || state.state === 'failed') return null
  const turn = items.findLast((i) => ['message', 'reply', 'question', 'handoff', 'closing'].includes(i.kind))
  // Brainstorming is done the moment Start is clicked, before Consolidation's run shows up.
  if (turn?.kind === 'handoff' && turn.payload.decision?.choice === 'start') return state.activity_label ?? 'Working on it ...'
  if (state.state === 'done') return null
  // An answered question card resumes the run without a message of its own (Consolidation).
  if (turn?.kind === 'question') {
    const answered = turn.payload.answer !== null && !turn.payload.obsolete
    // The header state can trail the run resuming, so "waiting for you" still counts here.
    return answered ? (state.activity_label ?? 'Working on it ...') : null
  }
  // A decided handoff card (Start, or keep talking) sets the run going without a message.
  if (turn?.kind === 'handoff') return turn.payload.decision !== null ? (state.activity_label ?? 'Working on it ...') : null
  if (turn?.kind !== 'message') return null
  const { delivery } = turn.payload
  // A queued message waits for Compose to be free; a held one is not being worked on.
  const waiting = delivery === 'sent' || (delivery === 'queued' && state.state === 'working')
  return waiting ? (state.activity_label ?? 'Working on it ...') : null
}

type Block = { key: string; item: SessionItem } | { key: string; activity: ActivityItem[] }

/**
 * Steps that went fine say nothing the thread doesn't: the working row already shows what is
 * running. Only a group with a failed step is worth the person's attention.
 */
const worthShowing = (b: Block) => !('activity' in b) || b.activity.some((a) => a.payload.state === 'failed')

/** Consecutive activity items become one group. */
function toBlocks(items: SessionItem[]): Block[] {
  const blocks: Block[] = []
  for (const item of items) {
    const last = blocks.at(-1)
    if (item.kind === 'activity') {
      if (last && 'activity' in last) last.activity.push(item)
      else blocks.push({ key: item.id, activity: [item] })
    } else blocks.push({ key: item.id, item })
  }
  return blocks
}

/** The session as one continuous thread; sticks to the bottom unless scrolled up. */
export function SessionThread({
  repo,
  items,
  hasMore,
  onLoadOlder,
  renderCard,
  onOpenDocument,
  renderClosingActions,
  readOnly = false,
  state,
}: SessionThreadProps) {
  const ref = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  const asked = useRef(false)
  const before = useRef<{ first?: string; height: number } | null>(null)
  const [away, setAway] = useState(false)

  const first = items[0]?.id
  const last = items.at(-1)
  // Re-render trigger for in-place changes (a step finishing) as well as new items.
  const waiting = awaitingReply(items, state)
  const tail = `${items.length}:${last?.id}:${JSON.stringify(last?.payload)}:${waiting !== null}`

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const prev = before.current
    if (prev && prev.first !== first) {
      // Older items were added above: keep what the person was reading where it was.
      el.scrollTop += el.scrollHeight - prev.height
      asked.current = false
    } else if (stuck.current) {
      el.scrollTop = el.scrollHeight
    }
    before.current = { first, height: el.scrollHeight }
  }, [first, tail])

  function onScroll() {
    const el = ref.current
    if (!el) return
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_PX
    stuck.current = atBottom
    setAway(!atBottom)
    if (el.scrollTop <= 0 && hasMore && !asked.current) {
      asked.current = true
      before.current = { first, height: el.scrollHeight }
      onLoadOlder()
    }
  }

  function jump() {
    const el = ref.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    stuck.current = true
    setAway(false)
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={ref}
        role="log"
        aria-live="polite"
        aria-label="Session thread"
        onScroll={onScroll}
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4"
      >
        {hasMore && (
          <Button size="sm" variant="ghost" className="self-center" onClick={onLoadOlder}>
            Load earlier messages
          </Button>
        )}
        {toBlocks(items.filter((i) => !(i.kind === 'run_status' && isQuietRunStatus(i))))
          .filter(worthShowing)
          .map((b) => (
          <Fragment key={b.key}>
            {'activity' in b ? (
              <ActivityGroup items={b.activity} />
            ) : (
              renderItem(b.item)
            )}
          </Fragment>
        ))}
        {waiting !== null && (
          <div role="status" className="flex items-center gap-2 font-mono text-xs text-muted">
            <Spinner />
            <span>{waiting}</span>
          </div>
        )}
      </div>
      {away && (
        <Button size="sm" variant="primary" className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-md" onClick={jump}>
          <ArrowDownIcon aria-hidden />
          Jump to latest
        </Button>
      )}
    </div>
  )

  function renderItem(item: SessionItem): ReactNode {
    switch (item.kind) {
      case 'chapter_started':
        return <ChapterDivider phase={item.payload.phase} />
      case 'message':
        return <MessageItem repo={repo} item={item} readOnly={readOnly} />
      case 'reply':
        return <ReplyItem item={item} />
      case 'question':
      case 'handoff':
        return renderCard(item)
      case 'run_status':
        return <RunStatusItem repo={repo} item={item} readOnly={readOnly} />
      case 'closing':
        return <ClosingCard item={item} onOpenDocument={onOpenDocument} actions={renderClosingActions?.(item)} />
      case 'activity':
        return null
    }
  }
}
