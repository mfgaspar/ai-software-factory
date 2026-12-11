import { Slot } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export const iconButtonVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center rounded-control border transition-tone',
    'disabled:pointer-events-none disabled:text-muted disabled:bg-transparent',
    '[&_svg]:size-4',
  ],
  {
    variants: {
      variant: {
        ghost: 'border-transparent bg-transparent text-ink hover:bg-paper-2',
        secondary: 'border-control-edge bg-paper text-ink hover:bg-paper-2',
        tertiary: 'border-line bg-card text-ink hover:bg-paper',
        danger: 'border-transparent bg-transparent text-critical hover:bg-critical-surface',
      },
      size: {
        sm: 'size-8 pointer-coarse:size-11',
        md: 'size-10 pointer-coarse:size-11',
      },
    },
    defaultVariants: { variant: 'ghost', size: 'md' },
  },
)

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'>,
    VariantProps<typeof iconButtonVariants> {
  /** Required: an icon-only button has no visible text. */
  'aria-label': string
  asChild?: boolean
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { className, variant, size, asChild = false, type, ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'button'
  return (
    <Comp
      ref={ref}
      type={asChild ? undefined : (type ?? 'button')}
      className={cn(iconButtonVariants({ variant, size }), className)}
      {...props}
    />
  )
})
