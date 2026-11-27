import { CopyIcon } from '@radix-ui/react-icons'
import { lazy, Suspense, useMemo, useState } from 'react'
import { useTrace } from '@/api/queries'
import type { RunEvent, Trace } from '@/api/types'
import { Button, Sheet, SheetContent, Tabs, TabsContent, TabsList, TabsTrigger, toast } from '@/ui'

const JsonViewer = lazy(() => import('./JsonViewer'))

function tryParse(s: string | null): unknown {
  if (s === null) return null
  try {
    return JSON.parse(s)
  } catch {
    return s
  }
}

/** The trace with each action's JSON-string input parsed, so it pretty-prints. */
export function readableTrace(trace: Trace) {
  const action = (a: Trace['steps'][number]['actions'][number]) => ({ ...a, input: tryParse(a.input) })
  return {
    ...trace,
    steps: trace.steps.map((s) => ({
      ...s,
      actions: s.actions.map(action),
      hooks: s.hooks.map((h) => ({ ...h, actions: h.actions.map(action) })),
    })),
    run_hooks: trace.run_hooks.map((h) => ({ ...h, actions: h.actions.map(action) })),
  }
}

function Viewer({ value, label }: { value: string; label: string }) {
  return (
    <div className="h-[calc(100dvh-10rem)] min-h-64 overflow-hidden rounded-sm bg-canvas">
      <Suspense fallback={<p className="p-4 font-mono text-xs text-term-system">Loading the viewer…</p>}>
        <JsonViewer value={value} label={label} />
      </Suspense>
    </div>
  )
}

/** Traceability JSON (desktop): the run's events and its trace, read-only. */
export function TraceabilitySheet({
  open,
  onOpenChange,
  runId,
  events,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  runId: string
  events: RunEvent[]
}) {
  const [tab, setTab] = useState('events')
  const trace = useTrace(open && tab === 'trace' ? runId : undefined)
  const eventsJson = useMemo(() => (open ? JSON.stringify(events, null, 2) : ''), [open, events])
  const traceJson = useMemo(() => (trace.data ? JSON.stringify(readableTrace(trace.data), null, 2) : ''), [trace.data])
  const current = tab === 'events' ? eventsJson : traceJson

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(current)
      toast({ title: 'Copied', description: tab === 'events' ? 'Events JSON' : 'Trace JSON', variant: 'success' })
    } catch {
      toast({ title: "Couldn't copy", description: 'The clipboard is not available here.', variant: 'error' })
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        title="Traceability JSON"
        description={runId}
        width={720}
        actions={
          <Button size="sm" variant="secondary" onClick={() => void copy()} disabled={!current}>
            <CopyIcon /> Copy
          </Button>
        }
      >
        <Tabs value={tab} onValueChange={setTab} className="px-5 pt-3">
          <TabsList>
            <TabsTrigger value="events">Events ({events.length})</TabsTrigger>
            <TabsTrigger value="trace">Trace</TabsTrigger>
          </TabsList>
          <TabsContent value="events">
            <Viewer value={eventsJson} label="Run events JSON" />
          </TabsContent>
          <TabsContent value="trace">
            {trace.isPending ? (
              <p className="font-mono text-xs text-muted">Loading the trace…</p>
            ) : trace.isError ? (
              <p className="font-mono text-xs text-critical-ink">Couldn't load the trace.</p>
            ) : (
              <Viewer value={traceJson} label="Run trace JSON" />
            )}
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}
