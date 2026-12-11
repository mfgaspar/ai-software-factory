import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import { CheckIcon, DividerHorizontalIcon } from '@radix-ui/react-icons'
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/cn'
import { useFieldControl } from './Field'

/** Checkbox (Radix: supports `checked="indeterminate"`). Wrap in <Field inline> for a label. */
export const Checkbox = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof CheckboxPrimitive.Root>>(
  function Checkbox({ className, ...props }, ref) {
    const field = useFieldControl(props)
    return (
      <CheckboxPrimitive.Root
        ref={ref}
        className={cn(
          'inline-flex size-[1.125rem] shrink-0 items-center justify-center rounded-control border border-control-edge bg-card text-inverse transition-tone',
          'hover:border-ink data-[state=checked]:border-ink data-[state=checked]:bg-ink',
          'data-[state=indeterminate]:border-ink data-[state=indeterminate]:bg-ink',
          'aria-invalid:border-critical disabled:cursor-not-allowed disabled:bg-paper-2 disabled:opacity-60',
          className,
        )}
        {...props}
        {...field}
      >
        <CheckboxPrimitive.Indicator>
          {props.checked === 'indeterminate' ? (
            <DividerHorizontalIcon className="size-3.5" />
          ) : (
            <CheckIcon className="size-3.5" />
          )}
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
    )
  },
)
