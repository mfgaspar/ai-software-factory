import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { MotionConfig } from 'motion/react'
import { useState, type ReactNode } from 'react'
import { createQueryClient } from '@/api/queries'
import type { ServerStore } from '@/api/servers'
import { ServersProvider } from '@/api/ServersProvider'
import { ToastProvider, TooltipProvider } from '@/ui'
import { ThemeProvider } from './ThemeProvider'

export interface ProvidersProps {
  children: ReactNode
  /** Tests pass their own (retry off) and a seeded server store. */
  queryClient?: QueryClient
  store?: ServerStore
}

/**
 * App-wide providers: server state (TanStack Query), the server list and sign-ins, tooltips
 * and toasts. MotionConfig reducedMotion="user" drops transform animations when the OS asks
 * for less motion.
 */
export function Providers({ children, queryClient, store }: ProvidersProps) {
  const [client] = useState(() => queryClient ?? createQueryClient())
  return (
    <ThemeProvider>
      <MotionConfig reducedMotion="user">
        <QueryClientProvider client={client}>
          <ServersProvider store={store}>
            <TooltipProvider>
              <ToastProvider>{children}</ToastProvider>
            </TooltipProvider>
          </ServersProvider>
        </QueryClientProvider>
      </MotionConfig>
    </ThemeProvider>
  )
}
