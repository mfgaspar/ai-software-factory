import * as TabsPrimitive from '@radix-ui/react-tabs'
import { forwardRef, type ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/cn'

/** Underline tabs on Radix Tabs (arrow keys move between triggers). */
export const Tabs = TabsPrimitive.Root

export const TabsList = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof TabsPrimitive.List>>(
  function TabsList({ className, ...props }, ref) {
    return (
      <TabsPrimitive.List
        ref={ref}
        className={cn('flex items-end gap-6 overflow-x-auto border-b border-line', className)}
        {...props}
      />
    )
  },
)

export const TabsTrigger = forwardRef<HTMLButtonElement, ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>>(
  function TabsTrigger({ className, ...props }, ref) {
    return (
      <TabsPrimitive.Trigger
        ref={ref}
        className={cn(
          '-mb-px inline-flex min-h-10 items-center gap-2 border-b-2 border-transparent px-0.5 pb-2 font-mono text-xs font-semibold whitespace-nowrap text-muted transition-tone',
          'hover:text-ink data-[state=active]:border-ink data-[state=active]:text-ink',
          'disabled:pointer-events-none disabled:opacity-60',
          className,
        )}
        {...props}
      />
    )
  },
)

export const TabsContent = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<typeof TabsPrimitive.Content>>(
  function TabsContent({ className, ...props }, ref) {
    return <TabsPrimitive.Content ref={ref} className={cn('pt-4', className)} {...props} />
  },
)
