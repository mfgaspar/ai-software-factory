import { useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { local } from '@/platform/storage'

const DEFAULT_DOCUMENTS_WIDTH = 260
const MIN_DOCUMENTS_WIDTH = 220
const MAX_DOCUMENTS_WIDTH = 420
const KEYBOARD_STEP = 16

function clampDocumentsWidth(width: number) {
  return Math.min(MAX_DOCUMENTS_WIDTH, Math.max(MIN_DOCUMENTS_WIDTH, Math.round(width)))
}

function readDocumentsWidth(key: string) {
  const saved = local.get(key)
  if (saved === null || saved.trim() === '') return DEFAULT_DOCUMENTS_WIDTH
  const width = Number(saved)
  return Number.isFinite(width) ? clampDocumentsWidth(width) : DEFAULT_DOCUMENTS_WIDTH
}

export function FoundationSplitPane({
  repo,
  conversation,
  documents,
}: {
  repo: string
  conversation: ReactNode
  documents: ReactNode
}) {
  const storageKey = `compose.foundation.documents-width.${repo}`
  const [documentsWidth, setDocumentsWidth] = useState(() => readDocumentsWidth(storageKey))
  const drag = useRef<{ startX: number; startWidth: number } | null>(null)

  const resizeTo = (width: number) => {
    const nextWidth = clampDocumentsWidth(width)
    setDocumentsWidth(nextWidth)
    local.set(storageKey, String(nextWidth))
  }

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    drag.current = { startX: event.clientX, startWidth: documentsWidth }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    resizeTo(drag.current.startWidth + drag.current.startX - event.clientX)
  }

  const stopDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    drag.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      resizeTo(documentsWidth - KEYBOARD_STEP)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      resizeTo(documentsWidth + KEYBOARD_STEP)
    }
  }

  return (
    <div
      className="grid min-w-0 grid-cols-1 gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_12px_var(--foundation-documents-width)] xl:gap-0"
      style={{ '--foundation-documents-width': `${documentsWidth}px` } as CSSProperties}
    >
      <div className="flex min-w-0 flex-col xl:min-h-0">{conversation}</div>
      <div
        role="separator"
        aria-label="Resize Documents panel"
        aria-orientation="vertical"
        aria-valuemin={MIN_DOCUMENTS_WIDTH}
        aria-valuemax={MAX_DOCUMENTS_WIDTH}
        aria-valuenow={documentsWidth}
        aria-valuetext={`${documentsWidth} pixels`}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={stopDrag}
        onPointerCancel={stopDrag}
        className="group hidden cursor-col-resize touch-none items-center justify-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink xl:flex"
      >
        <span
          aria-hidden="true"
          className="h-full w-px bg-line transition-colors group-hover:bg-ink/50 group-focus-visible:bg-ink"
        />
      </div>
      <div className="flex min-w-0 flex-col xl:min-h-0">{documents}</div>
    </div>
  )
}
