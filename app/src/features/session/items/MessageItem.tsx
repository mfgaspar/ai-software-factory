import type { SessionItem } from '@/api/types'
import { useMe } from '@/api/queries'
import { Badge, Button } from '@/ui'
import { cn } from '@/lib/cn'
import { useCancelMessage } from '../api'

type Message = Extract<SessionItem, { kind: 'message' }>

/** What a person said; while queued it can be cancelled by whoever sent it (not when read-only). */
export function MessageItem({ repo, item, readOnly = false }: { repo: string; item: Message; readOnly?: boolean }) {
  const me = useMe().data
  const cancel = useCancelMessage(repo)
  const { delivery, text } = item.payload
  const sender = item.payload.actor_id
  const own = !!me && (sender ? sender === me.id : !!item.by && item.by === me.name)
  return (
    <div className={cn('flex flex-col gap-1', own ? 'items-end' : 'items-start')}>
      <div className="flex items-center gap-2 font-mono text-xs text-muted">
        <span>{item.by ?? 'Someone'}</span>
        {delivery === 'queued' && <Badge variant="attention">queued</Badge>}
        {delivery === 'cancelled' && <Badge variant="neutral">cancelled</Badge>}
      </div>
      <div
        className={cn(
          'max-w-[85%] whitespace-pre-wrap rounded-control border border-line px-3 py-2 text-sm',
          own ? 'bg-paper-2' : 'bg-card',
          delivery === 'queued' && 'border-dashed',
          delivery === 'cancelled' && 'text-muted line-through',
        )}
      >
        {text}
      </div>
      {delivery === 'queued' && own && !readOnly && (
        <Button size="sm" variant="ghost" loading={cancel.isPending} onClick={() => cancel.mutate(item.id)}>
          Cancel
        </Button>
      )}
    </div>
  )
}
