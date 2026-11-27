import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

/** Small mono label on a translucent status tint. Tints are signals: don't use them decoratively. */
export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1.5 rounded-sm px-2 py-0.5 font-mono text-xs font-semibold whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'bg-neutral-tint text-ink',
        info: 'bg-info-tint text-info-ink',
        positive: 'bg-positive-tint text-positive-ink',
        critical: 'bg-critical-surface text-critical-ink',
        attention: 'bg-attention-tint text-attention-ink',
        outline: 'border border-line-strong bg-transparent text-ink',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
)

export type BadgeVariant = NonNullable<VariantProps<typeof badgeVariants>['variant']>

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

export const Badge = forwardRef<HTMLSpanElement, BadgeProps>(function Badge({ className, variant, ...props }, ref) {
  return <span ref={ref} className={cn(badgeVariants({ variant }), className)} {...props} />
})
