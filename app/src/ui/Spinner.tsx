import { cn } from '@/lib/cn'

export interface SpinnerProps {
  className?: string
  /** Accessible label; omit when a parent already announces busy state. */
  label?: string
  size?: 'sm' | 'md'
}

/** A small rotating round "C" ring in the current text colour. */
export function Spinner({ className, label, size = 'sm' }: SpinnerProps) {
  return (
    <span
      role={label ? 'status' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'inline-block shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent',
        size === 'sm' ? 'size-3.5' : 'size-5',
        className,
      )}
    />
  )
}
