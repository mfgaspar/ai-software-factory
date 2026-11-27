import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Cross2Icon } from '@radix-ui/react-icons'
import * as VisuallyHidden from '@radix-ui/react-visually-hidden'
import { AnimatePresence, motion } from 'motion/react'
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { fast, medium } from '@/lib/motion'
import { IconButton } from './IconButton'

/**
 * The root keeps its own open state (controlled or not) so content can animate out with
 * AnimatePresence + forceMount while Radix keeps focus trap, Escape and focus return.
 */
const OpenContext = createContext(false)

export interface DialogProps {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}

export function Dialog({ open, defaultOpen = false, onOpenChange, children }: DialogProps) {
  const [inner, setInner] = useState(defaultOpen)
  const controlled = open !== undefined
  const current = controlled ? open : inner
  const handleChange = useCallback(
    (next: boolean) => {
      if (!controlled) setInner(next)
      onOpenChange?.(next)
    },
    [controlled, onOpenChange],
  )
  return (
    <DialogPrimitive.Root open={current} onOpenChange={handleChange}>
      <OpenContext.Provider value={current}>{children}</OpenContext.Provider>
    </DialogPrimitive.Root>
  )
}

/** Use with `asChild` around a Button. */
export const DialogTrigger = DialogPrimitive.Trigger
/** Use with `asChild` around a Button. */
export const DialogClose = DialogPrimitive.Close

/** Read whether the surrounding Dialog / Sheet is open (for custom animated content). */
export function useDialogOpen() {
  return useContext(OpenContext)
}

export interface DialogContentProps {
  /** Required: names the dialog for screen readers (Dialog.Title). */
  title: ReactNode
  /** Required: describes the dialog (Dialog.Description). Hide it visually with hideDescription. */
  description: ReactNode
  hideDescription?: boolean
  size?: 'sm' | 'md' | 'lg'
  /** Show the top-right close button. Default true. */
  showClose?: boolean
  className?: string
  children?: ReactNode
  onOpenAutoFocus?: (event: Event) => void
}

const sizes = { sm: 'max-w-[400px]', md: 'max-w-[560px]', lg: 'max-w-[800px]' }

/**
 * Overlay element for Dialog and Sheet. A plain element factory, not a component: Radix's
 * Portal slots each child and passes it a ref, which a function component can't take.
 */
export function dialogOverlay() {
  return (
    <DialogPrimitive.Overlay asChild forceMount key="overlay">
      <motion.div
        className="fixed inset-0 z-40 bg-ink/40"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={fast}
      />
    </DialogPrimitive.Overlay>
  )
}

/** Title + description pair (description optionally visually hidden). */
export function dialogHeading(
  title: ReactNode,
  description: ReactNode,
  hideDescription: boolean,
  classes: { title: string; description: string },
) {
  return (
    <>
      <DialogPrimitive.Title className={classes.title}>{title}</DialogPrimitive.Title>
      {hideDescription ? (
        <VisuallyHidden.Root asChild>
          <DialogPrimitive.Description>{description}</DialogPrimitive.Description>
        </VisuallyHidden.Root>
      ) : (
        <DialogPrimitive.Description className={classes.description}>{description}</DialogPrimitive.Description>
      )}
    </>
  )
}

export function DialogContent({
  title,
  description,
  hideDescription = false,
  size = 'md',
  showClose = true,
  className,
  children,
  onOpenAutoFocus,
}: DialogContentProps) {
  const open = useDialogOpen()
  // AnimatePresence wraps the Portal so content can animate out before Radix unmounts it.
  return (
    <AnimatePresence>
      {open && (
        <DialogPrimitive.Portal forceMount>
          {dialogOverlay()}
          <div key="frame" className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center p-4">
            <DialogPrimitive.Content asChild forceMount onOpenAutoFocus={onOpenAutoFocus}>
              <motion.div
                className={cn(
                  'pointer-events-auto relative flex max-h-[calc(100dvh-2rem)] w-full flex-col overflow-y-auto',
                  'rounded-sm border border-line-strong bg-card p-6 text-ink focus:outline-none',
                  sizes[size],
                  className,
                )}
                initial={{ opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.97 }}
                transition={medium}
              >
                <div className="mb-5 flex flex-col gap-1.5 pr-8">
                  {dialogHeading(title, description, hideDescription, {
                    title: 'text-heading font-semibold',
                    description: 'text-sm text-muted',
                  })}
                </div>
                {showClose && (
                  <DialogPrimitive.Close asChild>
                    <IconButton aria-label="Close" size="sm" className="absolute top-4 right-4">
                      <Cross2Icon />
                    </IconButton>
                  </DialogPrimitive.Close>
                )}
                {children}
              </motion.div>
            </DialogPrimitive.Content>
          </div>
        </DialogPrimitive.Portal>
      )}
    </AnimatePresence>
  )
}

/** Action row at the bottom of a dialog: secondary actions first, the one primary last. */
export function DialogFooter({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn('mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4', className)}>
      {children}
    </div>
  )
}
