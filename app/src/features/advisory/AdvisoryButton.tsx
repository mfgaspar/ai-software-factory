import { useState } from 'react'
import { useRepos } from '@/api/queries'
import { Badge, Button, Popover, PopoverAnchor, PopoverContent } from '@/ui'
import { useStartTour } from './toTourStart'
import { useAdvisory } from './useAdvisory'

/** The top bar's Advisory: how many items need you; click starts the first one's tour. */
export function AdvisoryButton() {
  const repos = useRepos()
  const names = (repos.data ?? []).map((r) => r.name)
  const { lists } = useAdvisory(names)
  const startTour = useStartTour(lists)
  const [open, setOpen] = useState(false)
  const first = lists.forYou[0]
  const label = lists.badge > 0 ? `Advisory, ${lists.badge} need you` : 'Advisory'
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Button
          variant="ghost"
          size="sm"
          aria-label={label}
          className="shrink-0"
          onClick={() => (first ? startTour(first) : setOpen((o) => !o))}
        >
          Advisory
          {lists.badge > 0 && <Badge variant="attention" aria-hidden>{lists.badge}</Badge>}
        </Button>
      </PopoverAnchor>
      <PopoverContent align="end" className="text-sm">
        Nothing needs you right now.
      </PopoverContent>
    </Popover>
  )
}
