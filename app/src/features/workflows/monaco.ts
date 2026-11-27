/*
 * Monaco, bundled locally (no CDN): @monaco-editor/react loads this copy instead of fetching
 * one. Only the editor worker is needed (YAML has no language worker). Imported only by
 * YamlEditor, which the screen loads lazily, so Monaco stays in its own chunk.
 */
import { loader } from '@monaco-editor/react'
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'

// Another screen may have set this up already (with more workers): keep theirs.
self.MonacoEnvironment ??= {
  getWorker: () => new EditorWorker(),
}

loader.config({ monaco })

/** Our token colours, read from the CSS variables so the editor follows tokens.css. */
function cssVar(name: string): string | null {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : null
}

export const THEME = 'compose-yaml'

let defined = false
export function defineTheme(m: typeof monaco = monaco) {
  if (defined) return
  defined = true
  const bg = cssVar('--canvas')
  const text = cssVar('--term-text')
  const system = cssVar('--term-system')
  const colors: Record<string, string> = {}
  if (bg) Object.assign(colors, { 'editor.background': bg, 'editorGutter.background': bg })
  if (text) colors['editor.foreground'] = text
  if (system) colors['editorLineNumber.foreground'] = system
  // YAML tokens: keys are `type`, values `string`/`number`/`keyword`.
  const rule = (token: string, name: string) => {
    const c = cssVar(name)
    return c ? [{ token, foreground: c.replace(/^#/, '') }] : []
  }
  const rules = [
    ...rule('type', '--term-tool'),
    ...rule('string', '--term-result'),
    ...rule('number', '--term-text'),
    ...rule('keyword', '--term-error'),
    ...rule('comment', '--term-system'),
    ...rule('operators', '--term-system'),
  ]
  m.editor.defineTheme(THEME, { base: 'vs-dark', inherit: true, rules, colors })
}

export { monaco }
