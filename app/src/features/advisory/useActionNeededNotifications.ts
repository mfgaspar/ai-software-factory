import { useEffect, useRef } from 'react'
import { errorMessage } from '@/api/client'
import { platform, type Platform } from '@/platform'
import { toast } from '@/ui'
import type { AdvisoryRow } from './lists'

function identity(serverId: string | null, row: AdvisoryRow): string {
  return JSON.stringify([
    serverId,
    row.repo,
    row.item.key,
    row.suggestion.situation,
    row.item.run_id,
    row.item.waiting_for?.step_id,
  ])
}

export function useActionNeededNotifications({
  serverId,
  rows,
  loading,
  notifications = platform.desktopNotifications,
}: {
  serverId: string | null
  rows: AdvisoryRow[]
  loading: boolean
  notifications?: Platform['desktopNotifications']
}) {
  const previous = useRef<{ serverId: string | null; actionable: Set<string> } | null>(null)

  useEffect(() => {
    if (loading) return

    const current = new Set(rows.map((row) => identity(serverId, row)))
    const last = previous.current
    if (!last || last.serverId !== serverId) {
      previous.current = { serverId, actionable: current }
      return
    }

    const added = rows.filter((row) => !last.actionable.has(identity(serverId, row)))
    previous.current = { serverId, actionable: current }

    for (const row of added) {
      const title = `Action needed in ${row.repo}`
      const body = `${row.item.key}: ${row.item.title} - ${row.suggestion.headline}`
      if (typeof document !== 'undefined' && document.hasFocus()) {
        toast({ title, description: `${row.item.key}: ${row.item.title} - ${row.suggestion.headline}` })
      } else if (notifications) {
        void notifications.show({ title, body }).catch((error: unknown) => {
          toast({
            variant: 'error',
            title: "Couldn't show desktop notification",
            description: errorMessage(error),
          })
        })
      }
    }
  }, [loading, notifications, rows, serverId])
}
