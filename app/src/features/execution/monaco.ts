/*
 * Monaco from the local `monaco-editor` package (no CDN), with Vite-bundled workers. Only
 * JsonViewer imports this, and JsonViewer is lazy, so Monaco loads when the Traceability
 * sheet opens.
 */
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import JsonWorker from 'monaco-editor/language/json/json.worker?worker'

declare global {
  interface Window {
    MonacoEnvironment?: { getWorker(workerId: string, label: string): Worker }
  }
}

window.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    return label === 'json' ? new JsonWorker() : new EditorWorker()
  },
}

loader.config({ monaco })

export const CANVAS_THEME = 'compose-canvas'

function token(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || fallback
}

/** Hex without `#` (Monaco token rules want that). Colours come from the CSS tokens. */
function bare(color: string): string {
  return color.replace(/^#/, '')
}

let defined = false

/** A dark theme on the canvas tokens (terminal colours), defined once. */
export function defineCanvasTheme(m: typeof monaco = monaco) {
  if (defined) return
  defined = true
  const canvas = token('--canvas', 'black')
  const text = token('--term-text', 'white')
  const tool = token('--term-tool', 'white')
  const result = token('--term-result', 'white')
  const system = token('--term-system', 'gray')
  m.editor.defineTheme(CANVAS_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: 'string.key.json', foreground: bare(tool) },
      { token: 'string.value.json', foreground: bare(result) },
      { token: 'number.json', foreground: bare(text) },
      { token: 'keyword.json', foreground: bare(system) },
      { token: 'delimiter', foreground: bare(system) },
    ],
    colors: {
      'editor.background': canvas,
      'editor.foreground': text,
      'editorLineNumber.foreground': system,
      'editorGutter.background': canvas,
    },
  })
}
