import Editor from '@monaco-editor/react'
import { CANVAS_THEME, defineCanvasTheme } from './monaco'

export interface JsonViewerProps {
  value: string
  /** Accessible name of the editor. */
  label: string
  height?: string | number
}

/** Read-only Monaco JSON view on the dark canvas. Lazy: import it with React.lazy. */
export default function JsonViewer({ value, label, height = '100%' }: JsonViewerProps) {
  return (
    <Editor
      height={height}
      language="json"
      value={value}
      theme={CANVAS_THEME}
      beforeMount={(m) => defineCanvasTheme(m)}
      loading={<p className="p-4 font-mono text-xs text-term-system">Loading the viewer…</p>}
      options={{
        readOnly: true,
        domReadOnly: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: 12,
        lineNumbersMinChars: 4,
        folding: true,
        wordWrap: 'on',
        ariaLabel: label,
        automaticLayout: true,
      }}
    />
  )
}
