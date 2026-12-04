import { useEffect, useMemo, useRef } from 'react'
import { useChanges, useRun, useRunEventLog, useWorkflow, useWorkItem } from '@/api/queries'
import { useRunEvents } from '@/api/sse'
import type { RunEvent, StepChanges } from '@/api/types'
import { buildPipeline } from './pipeline'

/**
 * Everything the execution screen shows: the item (polled), its latest run (polled until it
 * ends), the workflow definition, the run's events (streamed while it runs, the stored log
 * otherwise) and its changes per step. `stream: false` (mobile: no log is shown) never opens
 * the event stream.
 */
export function useExecution(
  repo: string | undefined,
  key: string | undefined,
  { stream: streamOn = true }: { stream?: boolean } = {},
) {
  const item = useWorkItem(repo, key)
  const runId = item.data?.run_id ?? undefined
  const run = useRun(runId)
  const workflow = useWorkflow(repo, item.data?.workflow)
  const runStatus = run.data?.status
  const live = runStatus === 'created' || runStatus === 'running'

  const stream = useRunEvents(runId, { enabled: live && streamOn })
  const log = useRunEventLog(runId, { enabled: !!run.data && !live })
  const changes = useChanges(runId)

  // The stored log and the changes go stale when the run moves on: refetch on each change of
  // status, and the changes on each poll while it runs.
  const prevStatus = useRef(runStatus)
  const { refetch: refetchLog } = log
  const { refetch: refetchChanges } = changes
  useEffect(() => {
    if (prevStatus.current && runStatus && prevStatus.current !== runStatus) {
      if (!live) void refetchLog()
      void refetchChanges()
    }
    prevStatus.current = runStatus
  }, [runStatus, live, refetchLog, refetchChanges])
  useEffect(() => {
    if (live && run.dataUpdatedAt) void refetchChanges()
  }, [live, run.dataUpdatedAt, refetchChanges])

  const events: RunEvent[] = live ? stream.events : (log.data ?? stream.events)
  const definition = workflow.data?.definition
  const steps = run.data?.steps
  const completed = runStatus === 'completed'
  const groups = useMemo(() => buildPipeline(definition, steps ?? [], completed), [definition, steps, completed])
  const changesByExec = useMemo(() => {
    const m = new Map<string, StepChanges>()
    for (const s of changes.data?.steps ?? []) m.set(s.exec_id, s)
    return m
  }, [changes.data])

  return {
    item,
    run,
    workflow,
    runId,
    live,
    stream,
    events,
    eventsLoading: !live && !!runId && log.isPending,
    groups,
    changesByExec,
    changes,
  }
}

export type Execution = ReturnType<typeof useExecution>
