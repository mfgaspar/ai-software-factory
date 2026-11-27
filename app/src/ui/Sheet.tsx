import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Cross2Icon } from '@radix-ui/react-icons'
import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { medium } from '@/lib/motion'
import { Dialog, DialogClose, DialogTrigger, dialogHeading, dialogOverlay, useDialogOpen, type DialogProps } from './Dialog'
import { IconButton } from './IconButton'

/** Right-side drawer built on Dialog (same focus trap, Escape and focus return). */
export function Sheet(props: DialogProps) {
  return <Dialog {...props} />
}
export const SheetTrigger = DialogTrigger
export const SheetClose = DialogClose

export interface SheetContentProps {
  /** Required: Dialog.Title. */
  title: ReactNode
  /** Required: Dialog.Description (hide visually with hideDescription). */
  description: ReactNode
  hideDescription?: boolean
  /** CSS width, e.g. 480 or "40rem". Capped at the viewport. Default 560. */
  width?: number | string
  /** Extra controls in the header, left of the close button. */
  actions?: ReactNode
  className?: string
  children?: ReactNode
}

export function SheetContent({
  title,
  description,
  hideDescription = false,
  width = 560,
  actions,
  className,
  children,
}: SheetContentProps) {
  const open = useDialogOpen()
  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Portal forceMount>
          {dialogOverlay()}
          <DialogPrimitive.Content asChild forceMount key="sheet">
            <motion.div
              className={cn(
                'fixed inset-y-0 right-0 z-50 flex max-w-full flex-col border-l border-line-strong bg-card text-ink focus:outline-none',
                className,
              )}
              style={{ width: typeof width === 'number' ? `${width}px` : width }}
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={medium}
            >
              <header className="flex min-h-header items-center gap-3 border-b border-line px-5">
                <div className="flex min-w-0 flex-1 flex-col">
                  {dialogHeading(title, description, hideDescription, {
                    title: 'truncate font-mono text-sm font-bold',
                    description: 'truncate text-xs text-muted',
                  })}
                </div>
                {actions}
                <DialogPrimitive.Close asChild>
                  <IconButton aria-label="Close" size="sm">
                    <Cross2Icon />
                  </IconButton>
                </DialogPrimitive.Close>
              </header>
              <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
            </motion.div>
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}
