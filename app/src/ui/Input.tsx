import { cva } from 'class-variance-authority'
import { forwardRef, type InputHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { useFieldControl } from './Field'

/** Shared look for text controls: white, line-strong edge, 4px radius, mono 14px, 12/16 padding. */
export const controlVariants = cva([
  'w-full rounded-control border border-control-edge bg-card px-4 py-3 font-mono text-sm text-ink',
  'placeholder:text-muted transition-tone hover:border-ink/40',
  'disabled:cursor-not-allowed disabled:bg-paper-2 disabled:text-muted',
  'aria-invalid:border-critical aria-invalid:bg-critical-surface/40',
  'read-only:bg-paper',
])

export type InputProps = InputHTMLAttributes<HTMLInputElement>

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, ...props },
  ref,
) {
  const field = useFieldControl(props)
  return <input ref={ref} className={cn(controlVariants(), 'min-h-11', className)} {...props} {...field} />
})

export type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement>

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, rows = 4, ...props },
  ref,
) {
  const field = useFieldControl(props)
  return (
    <textarea ref={ref} rows={rows} className={cn(controlVariants(), 'resize-y', className)} {...props} {...field} />
  )
})
