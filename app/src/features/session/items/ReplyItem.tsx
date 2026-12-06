import type { SessionItem } from '@/api/types'
import { MarkdownContent } from '@/ui/MarkdownContent'

type Reply = Extract<SessionItem, { kind: 'reply' }>

/** What Compose said, as markdown. */
export function ReplyItem({ item }: { item: Reply }) {
  const warnings = item.payload.warnings ?? []
  return (
    <div className="flex flex-col gap-2 text-sm">
      <MarkdownContent text={item.payload.text} />
      {warnings.length > 0 && (
        <ul className="list-disc pl-5 text-xs text-attention-ink">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
