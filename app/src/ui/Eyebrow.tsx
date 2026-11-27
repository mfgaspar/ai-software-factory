import { forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

/** `/ LABEL` mono caption (DESIGN.md's eyebrow), with the red slash marker. */
export const Eyebrow = forwardRef<HTMLParagraphElement, HTMLAttributes<HTMLParagraphElement> & { as?: 'p' | 'h2' | 'h3' | 'span' }>(
  function Eyebrow({ className, children, as: Tag = 'p', ...props }, ref) {
    return (
      <Tag
        ref={ref}
        className={cn('font-mono text-xs font-semibold tracking-wider text-ink uppercase', className)}
        {...props}
      >
        <span aria-hidden className="mr-1.5 font-extrabold text-critical">
          /
        </span>
        {children}
      </Tag>
    )
  },
)
