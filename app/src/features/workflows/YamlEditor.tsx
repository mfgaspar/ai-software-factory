import Editor, { type OnMount } from '@monaco-editor/react'
import { useEffect, useRef } from 'react'
import { Spinner } from '@/ui'
import { defineThemes, YAML_THEME } from '@/lib/monaco'
import { lineOfStep } from './graph'

type EditorInstance = Parameters<OnMount>[0]

export interface YamlEditorProps {
  value: string
  onChange: (value: string) => void
  readOnly: boolean
  /** Step whose `id:` line to reveal and select. */
  highlightId?: string | null
}

/** Controlled Monaco editor on the original workflow YAML (loaded lazily). */
export default function YamlEditor({ value, onChange, readOnly, highlightId }: YamlEditorProps) {
  const editorRef = useRef<EditorInstance | null>(null)

  const reveal = (editor: EditorInstance | null, id: string | null | undefined) => {
    if (!editor || !id) return
    const line = lineOfStep(value, id)
    if (!line) return
    editor.revealLineInCenter(line)
    const model = editor.getModel()
    const end = model ? model.getLineMaxColumn(line) : 1
    editor.setSelection({ startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: end })
  }

  useEffect(() => {
    reveal(editorRef.current, highlightId)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reveal reads value; re-run on either
  }, [highlightId, value])

  return (
    <Editor
      language="yaml"
      value={value}
      onChange={(text) => onChange(text ?? '')}
      theme={YAML_THEME}
      beforeMount={(m) => defineThemes(m as Parameters<typeof defineThemes>[0])}
      onMount={(editor) => {
        editorRef.current = editor
        reveal(editor, highlightId)
      }}
      loading={<Spinner />}
      options={{
        readOnly,
        domReadOnly: readOnly,
        minimap: { enabled: false },
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: 12,
        lineHeight: 18,
        scrollBeyondLastLine: false,
        wordWrap: 'on',
        renderLineHighlight: 'none',
        automaticLayout: true,
        padding: { top: 12, bottom: 12 },
        ariaLabel: readOnly ? 'Workflow YAML (read-only)' : 'Workflow YAML',
      }}
    />
  )
}
