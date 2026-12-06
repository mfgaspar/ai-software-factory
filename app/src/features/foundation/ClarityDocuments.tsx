import * as Collapsible from '@radix-ui/react-collapsible'
import { ChevronDownIcon } from '@radix-ui/react-icons'
import { useState } from 'react'
import { errorMessage } from '@/api/client'
import { useFoundationDocumentContent, useFoundationDocuments } from '@/api/queries'
import type { FoundationDocument } from '@/api/types'
import { cn } from '@/lib/cn'
import { Badge, Panel, Sheet, SheetContent, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@/ui'
import { MarkdownContent } from '@/ui/MarkdownContent'
import { formatSize } from '@/features/files/FileViewer'

type DocumentState = 'published' | 'working'
type SelectedDocument = { state: DocumentState; path: string }

const STATES: { state: DocumentState; label: string; variant: 'positive' | 'info' }[] = [
  { state: 'published', label: 'Published', variant: 'positive' },
  { state: 'working', label: 'Working', variant: 'info' },
]

function isAttachment(document: FoundationDocument) {
  return document.path === 'attachments' || document.path.startsWith('attachments/')
}

export function ClarityDocuments({ repo }: { repo: string }) {
  const documents = useFoundationDocuments(repo)
  const [selected, setSelected] = useState<SelectedDocument | null>(null)
  const [view, setView] = useState<'markdown' | 'code'>('markdown')
  const content = useFoundationDocumentContent(repo, selected?.state ?? null, selected?.path ?? null)
  const allDocuments = STATES.flatMap(({ state, label, variant }) =>
    (documents.data?.[state] ?? [])
      .filter((document) => !isAttachment(document))
      .map((document) => ({ ...document, state, label, variant })),
  )

  function selectDocument(document: SelectedDocument) {
    setSelected(document)
    setView('markdown')
  }

  const selectedMetadata = selected
    ? documents.data?.[selected.state].find((document) => document.path === selected.path)
    : undefined

  return (
    <>
      <Panel
        title="Fidelity documents"
        aria-label="Fidelity documents"
        className="flex min-w-0 max-h-[360px] flex-col xl:flex-1 xl:max-h-none desk:min-h-0"
        bodyClassName="min-h-0 flex-1 overflow-y-auto p-0"
        actions={documents.data ? (
          <span className="font-mono text-xs text-muted tabular-nums">{allDocuments.length}</span>
        ) : undefined}
      >
        {documents.isError ? (
          <p role="alert" className="px-4 py-3 font-mono text-xs text-critical-ink">
            {errorMessage(documents.error)}
          </p>
        ) : !documents.data ? (
          <div className="flex flex-col gap-2 p-4" role="status" aria-label="Loading Fidelity documents">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : allDocuments.length === 0 ? (
          <p className="px-4 py-3 text-sm text-muted">No Fidelity documents yet.</p>
        ) : (
          STATES.map(({ state, label }) => {
            const rows = allDocuments.filter((document) => document.state === state)
            if (!rows.length) return null
            return (
              <Collapsible.Root key={state} defaultOpen={state === 'published'}>
                <Collapsible.Trigger
                  aria-label={`Toggle ${label} Fidelity documents`}
                  className="group flex w-full items-center justify-between gap-2 bg-paper px-4 py-1.5 text-left font-mono text-caption font-semibold tracking-wider text-muted uppercase hover:bg-paper-2 focus-visible:bg-paper-2"
                >
                  {label}
                  <ChevronDownIcon aria-hidden="true" className="shrink-0 transition-transform group-data-[state=open]:rotate-180" />
                </Collapsible.Trigger>
                <Collapsible.Content asChild>
                  <section aria-label={`${label} Fidelity documents`}>
                    <ul>
                      {rows.map((document) => (
                        <li key={`${document.state}:${document.path}`} className="border-b border-line last:border-b-0">
                          <button
                            type="button"
                            aria-label={document.path}
                            title={document.path}
                            onClick={() => selectDocument({ state: document.state, path: document.path })}
                            className={cn(
                              'flex w-full items-center gap-2 px-4 py-2 text-left transition-tone hover:bg-paper focus-visible:bg-paper',
                              selected?.state === document.state && selected.path === document.path && 'bg-paper',
                            )}
                          >
                            <span className="flex min-w-0 flex-1 flex-col">
                              <span className="truncate font-mono text-xs text-ink">
                                {document.path.split('/').pop()}
                              </span>
                              {document.path.includes('/') && (
                                <span className="truncate font-mono text-caption text-muted">
                                  {document.path.slice(0, document.path.lastIndexOf('/'))}
                                </span>
                              )}
                            </span>
                            <Badge variant={document.variant}>{document.label}</Badge>
                            <span className="shrink-0 font-mono text-caption text-muted tabular-nums">
                              {formatSize(document.size)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                </Collapsible.Content>
              </Collapsible.Root>
            )
          })
        )}
      </Panel>
      <Sheet open={selected !== null} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent
          title={selected?.path ?? ''}
          description={selectedMetadata
            ? `${selected?.state === 'published' ? 'Published' : 'Working'} · ${formatSize(selectedMetadata.size)}`
            : 'Loading…'}
          width="min(960px, 92vw)"
        >
          <div className="flex h-full min-h-0 flex-col">
            {content.isError ? (
              <p role="alert" className="m-5 rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
                {errorMessage(content.error)}
              </p>
            ) : !content.data ? (
              <div className="flex flex-col gap-2 p-5" role="status" aria-label="Loading document content">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ) : (
              <Tabs
                value={view}
                onValueChange={(value) => setView(value as 'markdown' | 'code')}
                className="flex min-h-0 flex-1 flex-col"
              >
                <TabsList aria-label="Document view" className="mx-5 mt-4 self-start">
                  <TabsTrigger value="markdown">Markdown</TabsTrigger>
                  <TabsTrigger value="code">Raw Content</TabsTrigger>
                </TabsList>
                <TabsContent value="markdown" className="min-h-0 flex-1 overflow-auto p-5">
                  {content.data.text === '' ? (
                    <p className="text-sm text-muted">This document is empty.</p>
                  ) : (
                    <MarkdownContent text={content.data.text} />
                  )}
                </TabsContent>
                <TabsContent value="code" className="min-h-0 flex-1 overflow-auto bg-canvas p-5">
                  <pre aria-label="Document source" className="whitespace-pre-wrap break-words font-mono text-xs text-term-text">
                    {content.data.text || 'This document is empty.'}
                  </pre>
                </TabsContent>
              </Tabs>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
