import * as LabelPrimitive from '@radix-ui/react-label'
import { createContext, forwardRef, useContext, useId, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

interface FieldContextValue {
  id: string
  hintId?: string
  errorId?: string
  invalid: boolean
  required: boolean
}

const FieldContext = createContext<FieldContextValue | null>(null)

/** Read the surrounding Field, if any (for custom controls). */
export function useField() {
  return useContext(FieldContext)
}

/**
 * Props a control inside a <Field> should spread on its focusable element: id, aria-describedby,
 * aria-invalid and aria-required. Explicit props on the control win.
 */
export function useFieldControl(own: {
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling'
  required?: boolean
}) {
  const field = useContext(FieldContext)
  if (!field) return {}
  const describedBy = [own['aria-describedby'], field.hintId, field.errorId].filter(Boolean).join(' ')
  return {
    id: own.id ?? field.id,
    'aria-describedby': describedBy || undefined,
    'aria-invalid': own['aria-invalid'] ?? (field.invalid || undefined),
    'aria-required': field.required || undefined,
  }
}

export interface FieldProps {
  label: ReactNode
  /** Help text under the control, linked with aria-describedby. */
  hint?: ReactNode
  /** Error message; marks the control aria-invalid and is announced. */
  error?: ReactNode
  required?: boolean
  /** Optional id for the control; generated otherwise. */
  id?: string
  className?: string
  /** Puts the label beside the control (for Switch / Checkbox). */
  inline?: boolean
  children: ReactNode
}

/**
 * Label + control + hint + error. Controls from this kit (Input, Textarea, Select, Switch,
 * Checkbox) pick up the id and ARIA wiring from context; custom controls use useFieldControl().
 */
export function Field({ label, hint, error, required = false, id, className, inline = false, children }: FieldProps) {
  const autoId = useId()
  const controlId = id ?? `field-${autoId}`
  const hintId = hint ? `${controlId}-hint` : undefined
  const errorId = error ? `${controlId}-error` : undefined
  return (
    <FieldContext.Provider value={{ id: controlId, hintId, errorId, invalid: Boolean(error), required }}>
      <div className={cn('flex gap-1.5', inline ? 'flex-row-reverse items-center justify-end gap-3' : 'flex-col', className)}>
        <Label htmlFor={controlId}>
          {label}
          {required && (
            <span aria-hidden className="ml-1 text-critical">
              *
            </span>
          )}
        </Label>
        {children}
        {hint && !inline && (
          <p id={hintId} className="text-xs text-muted">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} role="alert" className="font-mono text-xs text-critical-ink">
            {error}
          </p>
        )}
      </div>
      {hint && inline && (
        <p id={hintId} className="mt-1 text-xs text-muted">
          {hint}
        </p>
      )}
    </FieldContext.Provider>
  )
}

export const Label = forwardRef<HTMLLabelElement, ComponentPropsWithoutRef<typeof LabelPrimitive.Root>>(
  function Label({ className, ...props }, ref) {
    return (
      <LabelPrimitive.Root
        ref={ref}
        className={cn('font-mono text-xs font-semibold text-ink select-none', className)}
        {...props}
      />
    )
  },
)
