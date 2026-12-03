import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
import { CheckIcon, ChevronRightIcon } from '@radix-ui/react-icons'
import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/cn'

/**
 *   <DropdownMenu>
 *     <DropdownMenuTrigger asChild><IconButton aria-label="Actions">…</IconButton></DropdownMenuTrigger>
 *     <DropdownMenuContent align="end">
 *       <DropdownMenuItem onSelect={…}>Inspect</DropdownMenuItem>
 *       <DropdownMenuSeparator />
 *       <DropdownMenuItem variant="danger">Abort</DropdownMenuItem>
 *     </DropdownMenuContent>
 *   </DropdownMenu>
 */
export const DropdownMenu = MenuPrimitive.Root
export const DropdownMenuTrigger = MenuPrimitive.Trigger
export const DropdownMenuGroup = MenuPrimitive.Group
export const DropdownMenuRadioGroup = MenuPrimitive.RadioGroup
export const DropdownMenuSub = MenuPrimitive.Sub

export const DropdownMenuContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.Content>
>(function DropdownMenuContent({ className, sideOffset = 4, ...props }, ref) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Content
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-48 overflow-hidden rounded-control border border-line-strong bg-card p-1 text-ink',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  )
})

const itemVariants = cva(
  [
    'relative flex min-h-9 cursor-default items-center gap-2 rounded-sm px-3 py-2 font-mono text-xs font-semibold outline-none select-none',
    'data-[disabled]:pointer-events-none data-[disabled]:text-muted [&_svg]:size-4',
  ],
  {
    variants: {
      variant: {
        default: 'data-[highlighted]:bg-paper-2',
        danger: 'text-critical-ink data-[highlighted]:bg-critical-surface',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

export interface DropdownMenuItemProps
  extends ComponentPropsWithoutRef<typeof MenuPrimitive.Item>,
    VariantProps<typeof itemVariants> {}

/** `variant="danger"` only for destructive items (abort, delete). */
export const DropdownMenuItem = forwardRef<HTMLDivElement, DropdownMenuItemProps>(function DropdownMenuItem(
  { className, variant, ...props },
  ref,
) {
  return <MenuPrimitive.Item ref={ref} className={cn(itemVariants({ variant }), className)} {...props} />
})

export const DropdownMenuCheckboxItem = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.CheckboxItem>
>(function DropdownMenuCheckboxItem({ className, children, ...props }, ref) {
  return (
    <MenuPrimitive.CheckboxItem ref={ref} className={cn(itemVariants(), 'pl-8', className)} {...props}>
      <MenuPrimitive.ItemIndicator className="absolute left-2 inline-flex">
        <CheckIcon />
      </MenuPrimitive.ItemIndicator>
      {children}
    </MenuPrimitive.CheckboxItem>
  )
})

export const DropdownMenuRadioItem = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.RadioItem>
>(function DropdownMenuRadioItem({ className, children, ...props }, ref) {
  return (
    <MenuPrimitive.RadioItem ref={ref} className={cn(itemVariants(), 'pl-8', className)} {...props}>
      <MenuPrimitive.ItemIndicator className="absolute left-2 inline-flex">
        <CheckIcon />
      </MenuPrimitive.ItemIndicator>
      {children}
    </MenuPrimitive.RadioItem>
  )
})

export const DropdownMenuLabel = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof MenuPrimitive.Label>>(
  function DropdownMenuLabel({ className, ...props }, ref) {
    return (
      <MenuPrimitive.Label
        ref={ref}
        className={cn('px-3 pt-2 pb-1 font-mono text-caption font-semibold tracking-wider text-muted uppercase', className)}
        {...props}
      />
    )
  },
)

export const DropdownMenuSeparator = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.Separator>
>(function DropdownMenuSeparator({ className, ...props }, ref) {
  return <MenuPrimitive.Separator ref={ref} className={cn('my-1 h-px bg-line', className)} {...props} />
})

/** Opens a nested menu: `<DropdownMenuSub><DropdownMenuSubTrigger>…</DropdownMenuSubTrigger><DropdownMenuSubContent>…` */
export const DropdownMenuSubTrigger = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.SubTrigger>
>(function DropdownMenuSubTrigger({ className, children, ...props }, ref) {
  return (
    <MenuPrimitive.SubTrigger
      ref={ref}
      className={cn(itemVariants(), 'data-[state=open]:bg-paper-2', className)}
      {...props}
    >
      {children}
      <ChevronRightIcon aria-hidden className="ml-auto" />
    </MenuPrimitive.SubTrigger>
  )
})

export const DropdownMenuSubContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof MenuPrimitive.SubContent>
>(function DropdownMenuSubContent({ className, sideOffset = 4, ...props }, ref) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.SubContent
        ref={ref}
        sideOffset={sideOffset}
        className={cn(
          'z-50 max-h-80 min-w-48 overflow-y-auto rounded-control border border-line-strong bg-card p-1 text-ink',
          className,
        )}
        {...props}
      />
    </MenuPrimitive.Portal>
  )
})
