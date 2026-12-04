import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { fast } from '@/lib/motion'
import { Button, Popover, PopoverAnchor, PopoverContent } from '@/ui'

export type TourView =
  | { kind: 'step'; title: string; why: string; index: number; count: number }
  | { kind: 'done'; more: number }
  | { kind: 'changed' }

export interface TourOverlayProps {
  view: TourView
  /** What the step points at; null for the end cards (shown mid-window). */
  target: HTMLElement | null
  onBack(): void
  onNext(): void
  onNextItem(): void
  onExit(): void
}

/** Room around the target inside the cut-out. */
const PAD = 6

/** The target's rect, kept current through window resizes, any scrolling and its own size changes. */
function useRect(el: HTMLElement | null) {
  const [rect, setRect] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    if (!el) {
      setRect(null)
      return
    }
    const update = () => setRect(el.getBoundingClientRect())
    update()
    const resize = new ResizeObserver(update)
    resize.observe(el)
    window.addEventListener('resize', update)
    // Capture: scrolling of the target's scroll parent (e.g. <main>) doesn't bubble.
    document.addEventListener('scroll', update, true)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', update)
      document.removeEventListener('scroll', update, true)
    }
  }, [el])
  return rect
}

const middle = () => new DOMRect(window.innerWidth / 2, window.innerHeight / 3, 0, 0)

/** A dimmed window with a cut-out around the target. Doesn't catch clicks. */
function Spotlight({ rect }: { rect: DOMRect }) {
  const reduce = useReducedMotion()
  return (
    <motion.div
      aria-hidden
      data-testid="tour-spotlight"
      className="pointer-events-none fixed inset-0 z-40 overflow-hidden"
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={fast}
    >
      <div
        className="absolute rounded-sm shadow-[0_0_0_9999px_rgb(0_0_0/0.4)] outline-2 outline-ink"
        style={{
          top: rect.top - PAD,
          left: rect.left - PAD,
          width: rect.width + PAD * 2,
          height: rect.height + PAD * 2,
        }}
      />
    </motion.div>
  )
}

/** The tour's spotlight and its card (a Popover anchored to the target). */
export function TourOverlay({ view, target, onBack, onNext, onNextItem, onExit }: TourOverlayProps) {
  const reduce = useReducedMotion()
  const rect = useRect(target)
  const labelId = useId()
  const card = useRef<HTMLDivElement>(null)
  const anchor = useMemo(
    () => ({
      current: {
        getBoundingClientRect: () => (target ? target.getBoundingClientRect() : middle()),
        contextElement: target ?? undefined,
      },
    }),
    [target],
  )

  useEffect(() => {
    target?.scrollIntoView({
      block: 'nearest',
      behavior: reduce ? 'auto' : 'smooth',
    })
  }, [target, reduce])

  // Each new step or end card takes focus, unless it's already in the card.
  const viewKey = view.kind === 'step' ? `step-${view.index}` : view.kind
  useEffect(() => {
    if (!card.current?.contains(document.activeElement)) card.current?.focus()
  }, [viewKey])

  return (
    <>
      {rect && <Spotlight rect={rect} />}
      <Popover open onOpenChange={(open) => !open && onExit()}>
        <PopoverAnchor virtualRef={anchor} />
        <PopoverContent
          ref={card}
          tabIndex={-1}
          aria-labelledby={labelId}
          side="bottom"
          sideOffset={PAD + 8}
          updatePositionStrategy="always"
          className="flex w-80 flex-col gap-3"
          // The person needs the page to do what the card says: clicks outside never close it.
          onInteractOutside={(e) => e.preventDefault()}
          // Focus goes back to where it was when the tour ends (TourProvider does it).
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {view.kind === 'step' ? (
            <>
              <p className="font-mono text-xs text-muted">
                {view.index + 1} of {view.count}
              </p>
              <h2 id={labelId} className="text-sm font-semibold">
                {view.title}
              </h2>
              <p className="text-sm text-muted">{view.why}</p>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="primary" onClick={onNext}>
                  {view.index + 1 === view.count ? 'Finish' : 'Next'}
                </Button>
                <Button size="sm" variant="tertiary" onClick={onBack} disabled={view.index === 0}>
                  Back
                </Button>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={onExit}>
                  Exit
                </Button>
              </div>
            </>
          ) : (
            <>
              <p id={labelId} className="text-sm font-semibold">
                {view.kind === 'changed'
                  ? 'This item has changed since. Nothing to show.'
                  : view.more > 0
                    ? `Done. ${view.more} more action${view.more === 1 ? '' : 's'} needed.`
                    : 'Done. Nothing else needs you.'}
              </p>
              <div className="flex items-center gap-2">
                {view.kind === 'done' && view.more > 0 && (
                  <Button size="sm" variant="primary" onClick={onNextItem}>
                    Next item
                  </Button>
                )}
                <Button size="sm" variant="tertiary" onClick={onExit}>
                  Close
                </Button>
              </div>
            </>
          )}
        </PopoverContent>
      </Popover>
    </>
  )
}
