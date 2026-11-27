import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { ToastProvider, TooltipProvider } from '@/ui'

/**
 * App-wide UI providers. Later tasks add QueryClientProvider, auth and server context here.
 * MotionConfig reducedMotion="user" drops transform animations when the OS asks for less motion.
 */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider>
        <ToastProvider>{children}</ToastProvider>
      </TooltipProvider>
    </MotionConfig>
  )
}
