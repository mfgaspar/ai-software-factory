import { ChevronLeftIcon, ChevronRightIcon } from '@radix-ui/react-icons'
import { cn } from '@/lib/cn'
import { IconButton } from './IconButton'
import { Tip } from './Tooltip'

/** Edge control for hiding or restoring a side rail. */
export function RailToggle({
  visible,
  label,
  controls,
  onToggle,
}: {
  visible: boolean
  label: string
  controls: string
  onToggle: () => void
}) {
  const action = `${visible ? 'Hide' : 'Show'} ${label}`
  return (
    <Tip content={action} side="left">
      <IconButton
        size="sm"
        variant="ghost"
        className={cn(
          'relative h-20 w-6 hover:bg-transparent before:absolute before:inset-y-0 before:inset-x-1 before:rounded-control before:border before:border-control-edge pointer-coarse:h-20 pointer-coarse:w-11 pointer-coarse:before:inset-x-[14px] [&_svg]:relative [&_svg]:size-3',
          visible
            ? 'before:bg-paper hover:before:bg-paper-2'
            : 'text-inverse before:bg-ink hover:before:bg-ink/85',
        )}
        aria-label={action}
        aria-expanded={visible}
        aria-controls={controls}
        onClick={onToggle}
      >
        {visible ? <ChevronRightIcon aria-hidden="true" /> : <ChevronLeftIcon aria-hidden="true" />}
      </IconButton>
    </Tip>
  )
}
