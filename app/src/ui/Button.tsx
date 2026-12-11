import { Slot, Slottable } from '@radix-ui/react-slot'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { Spinner } from './Spinner'

/*
 * Usage rule (DESIGN.md): at most ONE `primary` button per row. Rank the others with
 * `secondary` / `tertiary` / `ghost`. `danger` is for destructive actions only (abort,
 * delete, reject) — never for an ordinary CTA, and never shown red when disabled.
 */
export const buttonVariants = cva(
  [
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap select-none',
    'rounded-control border font-mono font-bold transition-tone',
    'disabled:pointer-events-none disabled:border-line disabled:bg-paper-2 disabled:text-muted',
    'aria-disabled:pointer-events-none aria-disabled:border-line aria-disabled:bg-paper-2 aria-disabled:text-muted',
    '[&_svg]:size-4 [&_svg]:shrink-0',
  ],
  {
    variants: {
      variant: {
        primary: 'border-transparent bg-ink text-inverse hover:bg-ink/85',
        secondary: 'border-control-edge bg-paper text-ink hover:bg-paper-2',
        tertiary: 'border-line bg-card text-ink hover:bg-paper',
        ghost: 'border-transparent bg-transparent text-ink hover:bg-paper-2',
        danger: 'border-transparent bg-critical text-inverse hover:bg-critical-ink',
      },
      size: {
        sm: 'min-h-8 px-3 py-1.5 text-xs pointer-coarse:min-h-11',
        md: 'min-h-11 px-5 py-3 text-sm',
        lg: 'min-h-12 px-6 py-3.5 text-base',
      },
      fullWidth: { true: 'w-full' },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  /** Render the child element (e.g. a router `Link`) with button styling. */
  asChild?: boolean
  /** Shows a spinner, sets aria-busy and blocks clicks. */
  loading?: boolean
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant, size, fullWidth, asChild = false, loading = false, disabled, children, type, ...props },
  ref,
) {
  const Comp = asChild ? Slot : 'button'
  return (
    <Comp
      ref={ref}
      className={cn(buttonVariants({ variant, size, fullWidth }), className)}
      aria-busy={loading || undefined}
      {...(asChild
        ? { 'aria-disabled': disabled || loading || undefined }
        : { type: type ?? 'button', disabled: disabled || loading })}
      {...props}
    >
      {loading && <Spinner />}
      <Slottable>{children}</Slottable>
    </Comp>
  )
})
