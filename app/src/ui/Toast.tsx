import * as ToastPrimitive from '@radix-ui/react-toast'
import { Cross2Icon } from '@radix-ui/react-icons'
import { cva } from 'class-variance-authority'
import { useSyncExternalStore, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type ToastVariant = 'default' | 'error' | 'success'

export interface ToastOptions {
  title: ReactNode
  description?: ReactNode
  variant?: ToastVariant
  /** ms; default 5000, errors 8000. */
  duration?: number
}

interface ToastItem extends ToastOptions {
  id: number
  open: boolean
}

// A tiny module-level store so toasts can be raised from anywhere (query error handlers too).
let items: ToastItem[] = []
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

/** Raise a toast. Returns its id (for dismiss). */
export function toast(options: ToastOptions): number {
  const id = nextId++
  items = [...items, { ...options, id, open: true }]
  emit()
  return id
}

export function dismissToast(id: number) {
  items = items.map((t) => (t.id === id ? { ...t, open: false } : t))
  emit()
  // Let Radix play its close, then forget it.
  setTimeout(() => {
    items = items.filter((t) => t.id !== id)
    emit()
  }, 200)
}

export function useToast() {
  return { toast, dismiss: dismissToast }
}

const toastVariants = cva(
  'relative grid grid-cols-[1fr_auto] items-start gap-x-3 gap-y-1 rounded-sm border bg-card p-4 pr-3 text-ink',
  {
    variants: {
      variant: {
        default: 'border-line-strong',
        success: 'border-line-strong border-l-4 border-l-positive-ink',
        error: 'border-critical border-l-4 bg-critical-surface',
      },
    },
    defaultVariants: { variant: 'default' },
  },
)

/** Mount once near the root (Providers does). Renders the toast queue and the viewport. */
export function ToastProvider({ children }: { children?: ReactNode }) {
  const list = useSyncExternalStore(subscribe, () => items)
  return (
    <ToastPrimitive.Provider swipeDirection="right" label="Notification">
      {children}
      {list.map((t) => (
        <ToastPrimitive.Root
          key={t.id}
          open={t.open}
          onOpenChange={(open) => !open && dismissToast(t.id)}
          duration={t.duration ?? (t.variant === 'error' ? 8000 : 5000)}
          type={t.variant === 'error' ? 'foreground' : 'background'}
          className={toastVariants({ variant: t.variant })}
        >
          <ToastPrimitive.Title
            className={cn('font-mono text-sm font-bold', t.variant === 'error' && 'text-critical-ink')}
          >
            {t.title}
          </ToastPrimitive.Title>
          <ToastPrimitive.Close
            aria-label="Dismiss"
            className="row-span-2 inline-flex size-7 items-center justify-center rounded-control text-muted transition-tone hover:bg-paper-2 hover:text-ink"
          >
            <Cross2Icon />
          </ToastPrimitive.Close>
          {t.description && (
            <ToastPrimitive.Description className="text-sm text-ink">{t.description}</ToastPrimitive.Description>
          )}
        </ToastPrimitive.Root>
      ))}
      <ToastPrimitive.Viewport className="fixed right-0 bottom-0 z-[60] m-0 flex w-full max-w-[420px] list-none flex-col gap-2 p-4 outline-none" />
    </ToastPrimitive.Provider>
  )
}
