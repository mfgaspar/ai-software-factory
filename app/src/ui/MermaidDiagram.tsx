import { useEffect, useId, useState } from 'react'

/** The dark theme sets `data-theme="dark"` on the root; diagrams follow it. */
function isDark(): boolean {
  return document.documentElement.dataset.theme === 'dark'
}

function token(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}

/**
 * A Mermaid diagram drawn from its source. The library is loaded only when a document has one,
 * runs in strict mode (agents write this text), and a diagram that does not parse falls back to
 * its source with a note instead of breaking the page.
 */
export function MermaidDiagram({ source, fallback }: { source: string; fallback: React.ReactNode }) {
  const id = `mermaid-${useId().replace(/:/g, '')}`
  const [svg, setSvg] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [dark, setDark] = useState(isDark)

  useEffect(() => {
    const watch = new MutationObserver(() => setDark(isDark()))
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => watch.disconnect()
  }, [])

  useEffect(() => {
    let current = true
    setFailed(false)
    void (async () => {
      try {
        const { default: mermaid } = await import('mermaid')
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
          themeVariables: {
            darkMode: dark,
            background: 'transparent',
            fontFamily: 'inherit',
            primaryColor: token('--paper-2', dark ? '#2a2925' : '#f1efe9'),
            primaryTextColor: token('--ink', dark ? '#f2efe8' : '#1b1a17'),
            primaryBorderColor: token('--line-strong', '#8a867c'),
            lineColor: token('--muted', '#6b675e'),
            textColor: token('--ink', dark ? '#f2efe8' : '#1b1a17'),
          },
        })
        const { svg: drawn } = await mermaid.render(id, source)
        if (current) setSvg(drawn)
      } catch {
        if (current) setFailed(true)
      }
    })()
    return () => {
      current = false
    }
  }, [source, dark, id])

  if (failed) {
    return (
      <div className="space-y-1">
        <p role="status" className="text-xs text-muted">
          This diagram could not be drawn; showing its source.
        </p>
        {fallback}
      </div>
    )
  }
  if (!svg) return <div role="img" aria-label="Diagram loading" className="h-16 rounded-sm bg-paper-2" />
  return (
    <div
      role="img"
      aria-label="Diagram"
      className="overflow-x-auto rounded-sm border border-line bg-card p-3 [&_svg]:mx-auto [&_svg]:h-auto [&_svg]:max-w-full"
      // Mermaid's strict mode sanitises the SVG it returns.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
