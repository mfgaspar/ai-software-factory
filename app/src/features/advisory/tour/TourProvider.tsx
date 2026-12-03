import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { matchPath, useLocation, useNavigate } from 'react-router-dom'
import { useMe, useWorkItem } from '@/api/queries'
import { useServers } from '@/api/ServersProvider'
import type { WorkItem } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import { type TourId, suggestFor } from '../suggest'
import { findTourTarget, type TourTarget } from './target'
import { TourOverlay, type TourView } from './TourOverlay'

export interface TourStep {
  target: TourTarget
  /** What to do. */
  title: string | ((item: WorkItem) => string)
  /** Why, in one line. */
  why: string | ((item: WorkItem) => string)
  /** Checked against the live item whenever it changes; true moves on to the next step. */
  advanceWhen?: (item: WorkItem) => boolean
}

export interface TourStart {
  repo: string
  key: string
  /**
   * The situation this tour is for. Set, the tour ends as soon as the live item is no longer
   * in it (someone else acted): on the end card if the current step's action is what happened.
   */
  tourId?: TourId
  /** `[]` just opens the item and ends quietly. */
  steps: TourStep[]
  /** The tours still waiting, read (live) when this one ends. */
  remaining?: () => TourStart[]
}

export interface TourApi {
  active: boolean
  start(t: TourStart): void
  exit(): void
}

/** How long a step waits for its target to show up before it's skipped. */
export const TARGET_WAIT_MS = 2000

type Phase = { kind: 'step'; index: number; dir: 1 | -1 } | { kind: 'done'; rest: TourStart[] } | { kind: 'changed' }

interface Running {
  tour: TourStart
  /** The server it started on: switching servers ends it. */
  serverId: string | null
  /** Whether the item's screen has been reached: leaving it afterwards ends the tour. */
  arrived: boolean
  /** When it started (ms): an item cached from before then may be out of date. */
  startedAt: number
  phase: Phase
}

const ITEM_PATH = '/p/:repo/items/:key'

/** Step `index` (moving `dir`), or `past(r)` once beyond the last one. */
function stepAt(r: Running, index: number, dir: 1 | -1, past: (r: Running) => Phase): Running {
  if (index >= r.tour.steps.length) return { ...r, phase: past(r) }
  if (index < 0) return { ...r, phase: { kind: 'step', index: 0, dir: 1 } }
  return { ...r, phase: { kind: 'step', index, dir } }
}

/** The end card, with the tours still waiting read now (live). */
const done = (r: Running): Phase => ({ kind: 'done', rest: r.tour.remaining?.() ?? [] })
const changed = (): Phase => ({ kind: 'changed' })

const resolve = (text: string | ((item: WorkItem) => string), item: WorkItem) =>
  typeof text === 'function' ? text(item) : text

/**
 * The element for the current step, looked up live: waits up to TARGET_WAIT_MS for it to
 * appear (and again if it goes away), then calls `onMissing`. `lookup` null: look for nothing.
 */
function useTargetElement(lookup: { name: TourTarget; step: number } | null, onMissing: () => void) {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const missing = useRef(onMissing)
  useEffect(() => {
    missing.current = onMissing
  })
  const name = lookup?.name
  const step = lookup?.step
  useEffect(() => {
    setEl(null)
    if (!name) return
    let current: HTMLElement | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = () => {
      const found = findTourTarget(name)
      if (found) {
        clearTimeout(timer)
        timer = undefined
      } else if (timer === undefined) {
        timer = setTimeout(() => missing.current(), TARGET_WAIT_MS)
      }
      if (found !== current) {
        current = found
        setEl(found)
      }
    }
    check()
    const observer = new MutationObserver(check)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-advisory'],
    })
    return () => {
      observer.disconnect()
      clearTimeout(timer)
    }
  }, [name, step])
  return el
}

const TourContext = createContext<TourApi | null>(null)

/**
 * Runs guided tours of a work item: opens it, points at one control at a time and moves on
 * when the person does the thing (or the item changes). It only points; it never acts.
 * Needs the router, so it lives inside the shell.
 */
export function TourProvider({ children }: { children: ReactNode }) {
  const [running, setRunning] = useState<Running | null>(null)
  const navigate = useNavigate()
  const location = useLocation()
  const { search } = useDateRange()
  const { activeId } = useServers()
  const returnFocus = useRef<HTMLElement | null>(null)

  const start = useCallback(
    (t: TourStart) => {
      // A follow-on tour ("Next item") keeps the place focus returns to.
      if (!running) returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      navigate(projectPath(t.repo, `items/${encodeURIComponent(t.key)}`) + search)
      setRunning(
        t.steps.length === 0
          ? null
          : {
              tour: t,
              serverId: activeId,
              arrived: false,
              startedAt: Date.now(),
              phase: { kind: 'step', index: 0, dir: 1 },
            },
      )
    },
    [running, navigate, search, activeId],
  )
  const exit = useCallback(() => setRunning(null), [])

  // Give focus back to where it was once the tour is over.
  useEffect(() => {
    if (running || !returnFocus.current) return
    const el = returnFocus.current
    returnFocus.current = null
    const t = setTimeout(() => el.isConnected && el.focus())
    return () => clearTimeout(t)
  }, [running])

  // End conditions: another server, or leaving the item's screen once there.
  useEffect(() => {
    if (running && running.serverId !== activeId) setRunning(null)
  }, [running, activeId])
  const match = matchPath(ITEM_PATH, location.pathname)
  const onItem = !!running && match?.params.repo === running.tour.repo && match?.params.key === running.tour.key
  useEffect(() => {
    if (!running) return
    if (onItem && !running.arrived) setRunning({ ...running, arrived: true })
    else if (!onItem && running.arrived) setRunning(null)
  }, [running, onItem])

  const me = useMe().data
  const live = useWorkItem(running?.tour.repo, running?.tour.key)
  const item = running ? live.data : undefined
  // A failed background refresh of a loaded item is a blip, not a change.
  const failed = !!running && live.isError && !live.data
  // Only an item read since the tour started (or still fresh) can say the situation is over.
  const current = !!running && (!live.isStale || live.dataUpdatedAt >= running.startedAt)

  // The live item moved on: next step (or the end card).
  useEffect(() => {
    if (!item) return
    setRunning((r) => {
      if (!r || r.phase.kind !== 'step') return r
      const acted = !!r.tour.steps[r.phase.index].advanceWhen?.(item)
      // No longer the situation this tour is for: the rest of its steps point at nothing.
      if (current && r.tour.tourId && suggestFor(item, { repo: r.tour.repo, me })?.tour !== r.tour.tourId)
        return { ...r, phase: acted ? done(r) : changed() }
      return acted ? stepAt(r, r.phase.index + 1, 1, done) : r
    })
  }, [item, me, current])
  useEffect(() => {
    if (failed) setRunning((r) => (r ? { ...r, phase: changed() } : r))
  }, [failed])

  const phase = running?.phase
  const step = phase?.kind === 'step' && running?.arrived ? running.tour.steps[phase.index] : undefined
  const target = useTargetElement(
    // Only once the item has loaded: until then the screen may still be a skeleton.
    step && item && phase?.kind === 'step' ? { name: step.target, step: phase.index } : null,
    () =>
      setRunning((r) => {
        if (!r || r.phase.kind !== 'step') return r
        const { index, dir } = r.phase
        // Nothing earlier to go back to: carry on forwards instead.
        if (dir === -1 && index === 0) return stepAt(r, 1, 1, changed)
        return stepAt(r, index + dir, dir, changed)
      }),
  )

  const next = useCallback(
    () => setRunning((r) => (r && r.phase.kind === 'step' ? stepAt(r, r.phase.index + 1, 1, done) : r)),
    [],
  )
  const back = useCallback(
    () => setRunning((r) => (r && r.phase.kind === 'step' ? stepAt(r, r.phase.index - 1, -1, done) : r)),
    [],
  )
  const rest = phase?.kind === 'done' ? phase.rest : undefined
  const nextItem = useCallback(() => {
    const [first, ...others] = rest ?? []
    if (first) start({ ...first, remaining: first.remaining ?? (() => others) })
  }, [rest, start])

  let view: TourView | null = null
  if (running && phase && running.arrived) {
    if (phase.kind === 'done') view = { kind: 'done', more: phase.rest.length }
    else if (phase.kind === 'changed') view = { kind: 'changed' }
    else if (step && item && target)
      view = {
        kind: 'step',
        title: resolve(step.title, item),
        why: resolve(step.why, item),
        index: phase.index,
        count: running.tour.steps.length,
      }
  }

  // While a step waits for its target there is no card, but Esc still exits.
  const awaiting = !!running && !view
  useEffect(() => {
    if (!awaiting) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setRunning(null)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [awaiting])

  const api = useMemo<TourApi>(() => ({ active: !!running, start, exit }), [running, start, exit])
  return (
    <TourContext.Provider value={api}>
      {children}
      {view && (
        <TourOverlay
          view={view}
          target={view.kind === 'step' ? target : null}
          onBack={back}
          onNext={next}
          onNextItem={nextItem}
          onExit={exit}
        />
      )}
    </TourContext.Provider>
  )
}

export function useTour(): TourApi {
  const ctx = useContext(TourContext)
  if (!ctx) throw new Error('useTour needs a <TourProvider>')
  return ctx
}
