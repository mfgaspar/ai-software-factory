/*
 * The one Monaco setup: the local `monaco-editor` package (no CDN) with Vite-bundled workers,
 * MonacoEnvironment set once, and the app's two editor themes (JSON on the canvas, YAML) read
 * from the CSS tokens. Only lazily loaded components import this (JsonViewer, YamlEditor), so
 * Monaco stays out of the main chunk.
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

/** Fallbacks: the values in tokens.css, for when the variables can't be read. */
const FALLBACK: Record<string, string> = {
  '--canvas': '#06111f',
  '--term-text': '#e4e7ec',
  '--term-tool': '#8db4ea',
  '--term-result': '#86cfa5',
  '--term-error': '#f2897c',
  '--term-system': '#9aa3b2',
}

/** A CSS token as `#rrggbb` (Monaco wants hex), else its fallback. */
export function tokenHex(name: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : FALLBACK[name]
}

/** Hex without `#` (Monaco token rules want that). */
const bare = (color: string) => color.replace(/^#/, '')

export const JSON_THEME = 'compose-canvas'
export const YAML_THEME = 'compose-yaml'

let defined = false

/** Define both themes once (call from `beforeMount`). */
export function defineThemes(m: typeof monaco = monaco) {
  if (defined) return
  defined = true
  const c = (name: string) => tokenHex(name)
  const colors = {
    'editor.background': c('--canvas'),
    'editor.foreground': c('--term-text'),
    'editorLineNumber.foreground': c('--term-system'),
    'editorGutter.background': c('--canvas'),
  }
  const rule = (token: string, name: string) => ({ token, foreground: bare(c(name)) })
  m.editor.defineTheme(JSON_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      rule('string.key.json', '--term-tool'),
      rule('string.value.json', '--term-result'),
      rule('number.json', '--term-text'),
      rule('keyword.json', '--term-system'),
      rule('delimiter', '--term-system'),
    ],
    colors,
  })
  // YAML tokens: keys are `type`, values `string`/`number`/`keyword`.
  m.editor.defineTheme(YAML_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [
      rule('type', '--term-tool'),
      rule('string', '--term-result'),
      rule('number', '--term-text'),
      rule('keyword', '--term-error'),
      rule('comment', '--term-system'),
      rule('operators', '--term-system'),
    ],
    colors,
  })
}

export { monaco }
