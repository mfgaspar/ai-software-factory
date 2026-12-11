import { CheckIcon } from '@radix-ui/react-icons'
import { motion, useReducedMotion } from 'motion/react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { medium } from '@/lib/motion'
import { EmptyState } from '@/ui'

const STEPS = ['Project & Intention & Foundation', 'Backlog & config', 'Launch'] as const

/** The wizard's 3-step progress header: `1 Project & Intention & Foundation · 2 Backlog & config · 3 Launch`. */
export function WizardSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <nav aria-label="New project steps">
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 font-mono text-xs font-semibold">
        {STEPS.map((label, i) => {
          const n = i + 1
          const state = n < current ? 'done' : n === current ? 'current' : 'todo'
          return (
            <li key={label} className="flex items-center gap-3" aria-current={state === 'current' ? 'step' : undefined}>
              {i > 0 && (
                <span aria-hidden className="h-px w-6 bg-line-strong md:w-10" />
              )}
              <span className={cn('flex items-center gap-2', state === 'todo' ? 'text-muted' : 'text-ink')}>
                <span
                  aria-hidden
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-control border tabular-nums',
                    state === 'current' && 'border-ink bg-ink text-inverse',
                    state === 'done' && 'border-ink bg-card text-ink',
                    state === 'todo' && 'border-line-strong bg-card',
                  )}
                >
                  {state === 'done' ? <CheckIcon className="size-3.5" /> : n}
                </span>
                <span className={cn(state === 'current' && 'underline decoration-ink decoration-2 underline-offset-4')}>
                  {label}
                </span>
                {state === 'done' && <span className="sr-only">(done)</span>}
              </span>
            </li>
          )
        })}
      </ol>
    </nav>
  )
}

/** A step's content sliding in (a fade only with reduced motion). */
export function StepTransition({ step, children }: { step: string; children: ReactNode }) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      key={step}
      initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
      animate={{ opacity: 1, x: 0 }}
      transition={reduce ? { duration: 0 } : medium}
    >
      {children}
    </motion.div>
  )
}

/** FR-09: the wizard isn't part of the mobile companion. */
export function WizardOnMobile() {
  return (
    <div className="px-4 py-8">
      <EmptyState
        title="Create projects from the desktop app or a wider window"
        description="Setting up a project (Intention & Foundation, backlog sync and configuration) needs a wider screen."
      />
    </div>
  )
}
