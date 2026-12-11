import { useEffect, useMemo, useRef, useState } from 'react'
import { errorMessage } from '@/api/client'
import { cn } from '@/lib/cn'
import type { GrillCoverageMode, GrillSessionInfo } from '@/api/types'
import { MarkdownContent } from '@/ui/MarkdownContent'
import {
  Badge,
  Button,
  Checkbox,
  Panel,
  Sheet,
  SheetContent,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ErrorNote,
  toast,
} from '@/ui'
import { useGrillDocumentContent, useGrillDocuments, usePublishGrill } from './api'

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/

const DOCUMENT_DESCRIPTIONS: Record<string, string> = {
  'goal/problem.md': 'Defines the problem, why it matters, scope, and success criteria.',
  'goal/stakeholders.md': 'Identifies the people affected and their goals, constraints, and assumptions.',
  'goal/requirements.md': 'Records application-level quality requirements, constraints, and standards.',
  'goal/open-questions.md': 'Tracks unresolved questions, why they matter, and how to investigate them.',
  'goal/glossary.md': 'Defines shared project terminology.',
  'solution/solution.md': 'Explains the proposed approach, alternatives, rationale, and risks.',
  'failures/fmea.md': 'Prioritizes failure risks by impact and likelihood, with mitigation actions.',
  'solution/architecture.md': 'Describes system components, data flows, deployment, and security.',
  'product/prd.md': 'Summarizes the product, its users, goals, scope, and principles.',
  'product/ux-standards.md': 'Defines interaction, accessibility, localization, and design conventions.',
  'product/ai-behaviour.md': 'Documents AI use, model behavior, evaluation, and limitations.',
  'contracts/api.md': 'Sets API conventions for authentication, errors, and versioning.',
  'contracts/integrations.md': 'Records external systems, integration contracts, and failure handling.',
  'data/data-model.md': 'Describes core data entities, relationships, rules, migrations, and retention.',
  'ops/setup-guide.md': 'Explains prerequisites, environments, local setup, and troubleshooting.',
  'engineering/conventions.md': 'Defines repository structure, coding patterns, and naming style.',
  'quality/test-strategy.md': 'Describes test levels, quality gates, and completion criteria.',
  'engineering/security-standards.md': 'Sets secure coding, access, dependency, and security testing rules.',
  'ops/delivery.md': 'Covers branching, releases, rollback, observability, and operational response.',
  'engineering/agent-guardrails.md': 'Defines what agents may do, approval boundaries, and protected paths.',
  'summary.md': 'Summarizes the project, the solution, its key decisions, and its failure modes.',
}

export interface GrillGuidance {
  presetLabel: string
  coverageMode: GrillCoverageMode
  catalogPaths: string[]
  selectedPaths: string[]
  editable: boolean
}

export function GrillDocuments({
  repo,
  session,
  guidance,
  onCloseGuidance,
  onGuidanceChange,
  onApplyGuidance,
  applyingGuidance,
  guidanceError,
  requestedPath = null,
  onRequestHandled,
  publishNudge = null,
  unpublished = false,
  documentActions = {},
}: {
  repo: string
  session: GrillSessionInfo | null
  guidance: GrillGuidance | null
  onCloseGuidance: () => void
  onGuidanceChange: (paths: string[]) => void
  onApplyGuidance: () => Promise<void>
  applyingGuidance: boolean
  guidanceError: string | null
  /** A document the chat asked to open (a changed-file link). */
  requestedPath?: string | null
  onRequestHandled?: () => void
  /** Changes when the agent has just written documents: the Publish button blinks for 5s. */
  publishNudge?: string | null
  /** Documents here are not on the default branch yet: shown as a standing warning. */
  unpublished?: boolean
  /** The agent's latest action per file path: a created document it later edited is not "new". */
  documentActions?: Record<string, 'created' | 'edited'>
}) {
  const documents = useGrillDocuments(repo, session?.id ?? null)
  const publish = usePublishGrill(repo)
  const [nudging, setNudging] = useState(false)
  const seenNudge = useRef(publishNudge) // what was already there when the screen opened
  useEffect(() => {
    if (!publishNudge || publishNudge === seenNudge.current) return
    seenNudge.current = publishNudge
    setNudging(true)
    const timer = window.setTimeout(() => setNudging(false), 5000)
    return () => window.clearTimeout(timer)
  }, [publishNudge])
  const [selected, setSelected] = useState<string | null>(null)
  const [guidancePreview, setGuidancePreview] = useState<string | null>(null)
  const [view, setView] = useState<'markdown' | 'raw'>('markdown')
  const paths = useMemo(
    () => documents.data?.documents.map((document) => document.path) ?? [],
    [documents.data?.documents],
  )

  useEffect(() => {
    if (selected && !paths.includes(selected)) setSelected(null)
  }, [paths, selected])

  useEffect(() => {
    if (!requestedPath) return
    if (paths.includes(requestedPath)) {
      setSelected(requestedPath)
      onRequestHandled?.()
    } else if (documents.data) onRequestHandled?.()
  }, [requestedPath, paths, documents.data, onRequestHandled])

  useEffect(() => {
    if (!guidance) setGuidancePreview(null)
  }, [guidance])

  const contentPath = guidance ? guidancePreview : selected
  const content = useGrillDocumentContent(repo, session?.id ?? null, contentPath)
  const selectedLabel = contentPath?.replace(/^\.intention\//, '') ?? ''
  const showingGuidance = guidance !== null && guidancePreview === null
  const markdownText = content.data?.text?.replace(FRONTMATTER, '') ?? ''
  const selectedPaths = new Set(guidance?.selectedPaths ?? [])
  const existingDocumentPaths = new Set(documents.data?.documents.map((document) => document.path) ?? [])
  const includedPaths = guidance?.catalogPaths.filter((path) => selectedPaths.has(path)) ?? []
  const omittedPaths = guidance?.catalogPaths.filter((path) => !selectedPaths.has(path)) ?? []
  const sheetOpen = guidance !== null || selected !== null
  const renderGuidancePath = (path: string) => {
    const included = selectedPaths.has(path)
    const covered = existingDocumentPaths.has(path)
    const description = DOCUMENT_DESCRIPTIONS[path.replace(/^\.intention\//, '')]
    return (
      <li key={path} className="flex min-w-0 items-start gap-2">
        {guidance?.editable && (
          <Checkbox
            aria-label={`${included ? 'Remove' : 'Include'} ${path}`}
            checked={included}
            disabled={applyingGuidance}
            onCheckedChange={() => {
              onGuidanceChange(
                included
                  ? guidance.selectedPaths.filter((item) => item !== path)
                  : [...guidance.selectedPaths, path],
              )
            }}
          />
        )}
        <div className="min-w-0 flex-1">
          <Button
            variant="tertiary"
            size="sm"
            fullWidth
            className="min-w-0 flex-col items-stretch gap-1 whitespace-normal break-all py-2 text-left font-mono text-xs"
            aria-haspopup="dialog"
            aria-label={`Preview ${path}`}
            onClick={() => {
              setGuidancePreview(path)
              setView('markdown')
            }}
          >
            <span className="flex min-w-0 items-start justify-between gap-3">
              <span className="min-w-0 break-all">{path}</span>
              {covered && <Badge variant="positive">Covered</Badge>}
            </span>
            {description && (
              <span className="break-words font-sans text-xs font-normal text-muted">{description}</span>
            )}
          </Button>
        </div>
      </li>
    )
  }

  const closeSheet = () => {
    if (guidance) {
      setGuidancePreview(null)
      onCloseGuidance()
    } else {
      setSelected(null)
    }
  }

  return (
    <>
      <Panel
        title="Intention & Foundation documents"
        aria-label="Intention & Foundation documents"
        className="flex min-h-[360px] min-w-0 flex-col desk:min-h-0 desk:flex-1"
        bodyClassName="flex min-h-0 flex-1 flex-col p-0"
        actions={
          documents.data && (
            <span className="flex items-center gap-2">
              <span className="font-mono text-xs text-muted">
                {documents.data.source === 'worktree' ? 'Live workspace' : 'Default branch'}
              </span>
              {session && documents.data.source === 'worktree' && paths.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  className={cn(
                    unpublished && 'border-attention-ink bg-attention-tint text-attention-ink hover:bg-attention-tint',
                    nudging && 'animate-nudge',
                  )}
                  loading={publish.isPending}
                  onClick={() => {
                    setNudging(false)
                    publish.mutate(session.id, {
                      onSuccess: (done) =>
                        toast({
                          title: done.merged
                            ? `Documents merged into ${done.branch}`
                            : `${done.branch} already has these documents`,
                          variant: 'success',
                          duration: 4000,
                        }),
                    })
                  }}
                >
                  Publish to main
                </Button>
              )}
            </span>
          )
        }
      >
        {unpublished && !documents.isPending && paths.length > 0 && (
          <p
            role="status"
            className="border-b border-line bg-attention-tint px-3 py-2 text-xs text-attention-ink"
          >
            These documents are not on main yet. Workflows only see what is published: click{' '}
            <strong>Publish to main</strong> when you are done.
          </p>
        )}
        {documents.isError ? (
          <ErrorNote className="m-3">
            Couldn&apos;t load Foundation documents: {errorMessage(documents.error)}
          </ErrorNote>
        ) : documents.isPending ? (
          <div role="status" aria-label="Loading Foundation documents" className="flex flex-col gap-2 p-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : paths.length === 0 ? (
          <p className="p-3 text-sm text-muted">
            No Foundation documents yet. They will appear here as the Grill creates them.
          </p>
        ) : (
          <ul aria-label="Foundation document list" className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {documents.data.documents.map((document) => {
              const path = document.path.replace(/^\.intention\//, '')
              return (
                <li key={document.path}>
                  <Button
                    variant={selected === document.path ? 'secondary' : 'tertiary'}
                    size="sm"
                    fullWidth
                    aria-haspopup="dialog"
                    aria-current={selected === document.path ? 'true' : undefined}
                    aria-label={`Preview .intention/${path}`}
                    className="justify-start whitespace-normal break-all py-2 text-left font-mono text-xs"
                    onClick={() => {
                      setSelected(document.path)
                      setView('markdown')
                    }}
                  >
                    <span className="flex w-full items-baseline justify-between gap-3">
                      <span>{path}</span>
                      {document.change && (
                        <span
                          className="shrink-0 whitespace-nowrap text-muted"
                          aria-label={`${document.change.new && documentActions[document.path] !== 'edited' ? 'New, ' : ''}${document.change.added} lines added, ${document.change.removed} removed`}
                        >
                          {document.change.new && documentActions[document.path] !== 'edited' && (
                            <Badge variant="info" className="mr-1.5">New</Badge>
                          )}
                          <span className="text-positive-ink">+{document.change.added}</span>{' '}
                          <span className="text-critical-ink">−{document.change.removed}</span>
                        </span>
                      )}
                    </span>
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </Panel>

      <Sheet open={sheetOpen} onOpenChange={(open) => !open && closeSheet()}>
        <SheetContent
          title={showingGuidance ? 'Document guidance' : selectedLabel}
          description={showingGuidance
            ? `${guidance.presetLabel} · ${guidance.coverageMode === 'mandatory' ? 'Mandatory' : 'Optional'}`
            : documents.data?.source === 'worktree' ? 'Live workspace · Read only' : 'Default branch · Read only'}
          width="min(960px, 92vw)"
        >
          <div className="flex h-full min-h-0 flex-col">
            {showingGuidance ? (
              <>
                <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
                  <section aria-labelledby="grill-guidance-included-heading">
                    <h3 id="grill-guidance-included-heading" className="mb-2 font-mono text-sm font-semibold">
                      Included ({includedPaths.length})
                    </h3>
                    {includedPaths.length === 0 ? (
                      <p className="text-sm text-muted">No documents are included in this selection.</p>
                    ) : (
                      <ul className="space-y-1">{includedPaths.map(renderGuidancePath)}</ul>
                    )}
                  </section>
                  <section aria-labelledby="grill-guidance-omitted-heading">
                    <h3 id="grill-guidance-omitted-heading" className="mb-2 font-mono text-sm font-semibold">
                      Not included ({omittedPaths.length})
                    </h3>
                    {omittedPaths.length === 0 ? (
                      <p className="text-sm text-muted">All catalog documents are included.</p>
                    ) : (
                      <ul className="space-y-1">{omittedPaths.map(renderGuidancePath)}</ul>
                    )}
                  </section>
                </div>
                {guidanceError && (
                  <ErrorNote className="mx-3 mb-2">
                    {guidanceError}
                  </ErrorNote>
                )}
                {guidance.editable && (
                  <div className="flex justify-end border-t border-line p-3">
                    <Button disabled={applyingGuidance} onClick={() => void onApplyGuidance()}>
                      {applyingGuidance ? 'Applying…' : 'Apply selection'}
                    </Button>
                  </div>
                )}
              </>
            ) : (
              <>
                {guidancePreview && (
                  <div className="px-5 pt-4">
                    <Button
                      variant="tertiary"
                      size="sm"
                      onClick={() => setGuidancePreview(null)}
                    >
                      Back to Guidance
                    </Button>
                  </div>
                )}
                {content.isError ? (
                  <ErrorNote className="m-5">
                    Couldn&apos;t load this document: {errorMessage(content.error)}
                  </ErrorNote>
                ) : !content.data ? (
                  <div role="status" aria-label="Loading document content" className="flex flex-col gap-2 p-5">
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-4 w-3/4" />
                  </div>
                ) : content.data.binary ? (
                  <p role="alert" className="p-5 text-sm text-muted">This document is binary and can&apos;t be previewed.</p>
                ) : (
                  <>
                    {content.data.truncated && (
                      <p className="border-b border-line bg-attention-tint px-5 py-2 text-xs text-attention-ink">
                        Preview truncated; use Raw content to inspect the available text.
                      </p>
                    )}
                    <Tabs
                      value={view}
                      onValueChange={(value) => setView(value as 'markdown' | 'raw')}
                      className="flex min-h-0 flex-1 flex-col"
                    >
                      <TabsList aria-label="Document display" className="mx-5 mt-4 w-fit shrink-0">
                        <TabsTrigger value="markdown">Markdown</TabsTrigger>
                        <TabsTrigger value="raw">Raw content</TabsTrigger>
                      </TabsList>
                      <TabsContent value="markdown" className="min-h-0 flex-1 overflow-auto px-5 pt-4">
                        {markdownText.trim() ? (
                          <MarkdownContent text={markdownText} />
                        ) : (
                          <p className="text-sm text-muted">This document is empty.</p>
                        )}
                      </TabsContent>
                      <TabsContent value="raw" className="min-h-0 flex-1 overflow-auto bg-canvas p-5">
                        <pre className="whitespace-pre-wrap break-words font-mono text-xs text-term-text">
                          {content.data.text || 'This document is empty.'}
                        </pre>
                      </TabsContent>
                    </Tabs>
                  </>
                )}
              </>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
