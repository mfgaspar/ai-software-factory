import { forwardRef, type HTMLAttributes, type TdHTMLAttributes, type ThHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

/** Semantic table with hairline rows and a mono header. Scrolls sideways when narrow (`relative`, so sr-only cells stay inside the scroller). */
export const Table = forwardRef<HTMLTableElement, HTMLAttributes<HTMLTableElement> & { wrapperClassName?: string }>(
  function Table({ className, wrapperClassName, ...props }, ref) {
    return (
      <div className={cn('relative w-full overflow-x-auto', wrapperClassName)}>
        <table ref={ref} className={cn('w-full border-collapse text-left text-sm', className)} {...props} />
      </div>
    )
  },
)

export const THead = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(function THead(
  { className, ...props },
  ref,
) {
  return <thead ref={ref} className={cn('border-b border-line-strong', className)} {...props} />
})

export const TBody = forwardRef<HTMLTableSectionElement, HTMLAttributes<HTMLTableSectionElement>>(function TBody(
  { className, ...props },
  ref,
) {
  return <tbody ref={ref} className={cn('[&>tr:last-child]:border-b-0', className)} {...props} />
})

export const Tr = forwardRef<HTMLTableRowElement, HTMLAttributes<HTMLTableRowElement> & { interactive?: boolean }>(
  function Tr({ className, interactive = false, ...props }, ref) {
    return (
      <tr
        ref={ref}
        className={cn('border-b border-line transition-tone', interactive && 'cursor-pointer hover:bg-paper', className)}
        {...props}
      />
    )
  },
)

export const Th = forwardRef<HTMLTableCellElement, ThHTMLAttributes<HTMLTableCellElement>>(function Th(
  { className, scope = 'col', ...props },
  ref,
) {
  return (
    <th
      ref={ref}
      scope={scope}
      className={cn('px-3 py-2.5 font-mono text-xs font-semibold whitespace-nowrap text-muted', className)}
      {...props}
    />
  )
})

export const Td = forwardRef<HTMLTableCellElement, TdHTMLAttributes<HTMLTableCellElement>>(function Td(
  { className, ...props },
  ref,
) {
  return <td ref={ref} className={cn('px-3 py-3 align-middle', className)} {...props} />
})
