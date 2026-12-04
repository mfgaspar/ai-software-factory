import { useState } from 'react'
import { useCan } from '@/api/access'
import { ApiError } from '@/api/client'
import {
  useAnswerClarity,
  useClarity,
  useClarityQuestions,
  useMergeClarity,
  useStartClarity,
  useValidateClarity,
} from '@/api/queries'
import type { ClarityQuestion, ClarityStatus } from '@/api/types'
import { cn } from '@/lib/cn'
import {
  Badge,
  Button,
  Field,
  Input,
  Panel,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Skeleton,
  StatusBadge,
  Tip,
} from '@/ui'
import { ChipInput } from './ChipInput'
import { clarityGate, docMeta, isRunning } from './clarity'

/** Right half of step 1: the clarity foundation's documents, verdict, questions and merge. */
export function ClarityPanel({
  repo,
  title = 'Clarity',
  className,
  bodyClassName,
}: {
  repo: string
  title?: string
  className?: string
  bodyClassName?: string
}) {
  const { can } = useCan()
  const status = useClarity(repo)
  const s = status.data
  const run = s?.active_run ?? null
  const work = can('work', repo)
  const approve = can('approve', repo)
  const validate = useValidateClarity(repo)
  const merge = useMergeClarity(repo)
  const [pendingReason, setPendingReason] = useState<string | null>(null)
  const gate = clarityGate(s)

  const runActive = !!run && (isRunning(run.status) || run.status === 'paused')

  return (
    <Panel
      title={title}
      className={cn('flex flex-col', className)}
      bodyClassName={cn('flex flex-col gap-5', bodyClassName)}
      actions={run ? <StatusBadge status={run.status} /> : s?.started ? <Badge variant="neutral">Idle</Badge> : <Badge variant="neutral">Not started</Badge>}
    >
      {status.isPending ? (
        <Skeleton className="h-40" />
      ) : !s ? (
        <p className="font-mono text-sm text-critical-ink">Can’t load the clarity status.</p>
      ) : (
        <>
          {run && (
            <p className="flex flex-wrap items-center gap-2 font-mono text-xs text-muted">
              Run <span className="text-ink">{run.id}</span> · {run.workflow_id}
              {run.current_step_id ? ` · at ${run.current_step_id}` : ''}
            </p>
          )}
          {run?.workflow_id === 'brainstorm' && run.status !== 'completed' && run.status !== 'aborted' ? (
            <p className="rounded-sm border border-line bg-paper p-3 text-sm text-muted">
              The brainstorm is in progress. Clarity can start once it ends (approve the design summary, or abort it).
            </p>
          ) : (
            !runActive && <StartClarity repo={repo} started={s.started} />
          )}
          <Documents status={s} />
          <Verdict status={s} />
          <Questions repo={repo} />
          <div className="flex flex-col gap-2 border-t border-line pt-4">
            <div className="flex flex-wrap items-center gap-2">
              <Tip content={work.allowed ? (runActive ? 'A clarity run is in progress' : undefined) : work.reason}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!work.allowed || runActive || !s.started}
                  loading={validate.isPending}
                  onClick={() => validate.mutate()}
                >
                  Validate
                </Button>
              </Tip>
              <Tip content={approve.allowed ? (gate.merged ? 'Already merged' : !gate.passed ? 'Merge needs a current PASS verdict' : undefined) : approve.reason}>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!approve.allowed || !gate.passed || gate.merged}
                  loading={merge.isPending}
                  onClick={() => {
                    setPendingReason(null)
                    merge.mutate(undefined, {
                      onError: (err) => {
                        const body = err instanceof ApiError ? (err.body as { pending_reason?: string } | null) : null
                        setPendingReason(body?.pending_reason ?? (err instanceof ApiError ? err.detail : err.message))
                      },
                    })
                  }}
                >
                  Merge
                </Button>
              </Tip>
              {gate.merged && <Badge variant="positive">Merged</Badge>}
            </div>
            {pendingReason && (
              <p role="alert" className="font-mono text-xs text-critical-ink">
                Merge pending: {pendingReason}
              </p>
            )}
          </div>
        </>
      )}
    </Panel>
  )
}

function StartClarity({ repo, started }: { repo: string; started: boolean }) {
  const { can } = useCan()
  const work = can('work', repo)
  const start = useStartClarity(repo)
  const [mode, setMode] = useState<'mixed' | 'auto'>('mixed')
  const [sources, setSources] = useState<string[]>([])
  return (
    <div className="flex flex-col gap-3 rounded-sm border border-line bg-paper p-3">
      <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
        <Field label="Mode">
          <Select value={mode} onValueChange={(v) => setMode(v as 'mixed' | 'auto')} disabled={!work.allowed}>
            <SelectTrigger aria-label="Clarity mode" />
            <SelectContent>
              <SelectItem value="mixed">mixed</SelectItem>
              <SelectItem value="auto">auto</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label="Clarity sources (optional)">
          <ChipInput value={sources} onChange={setSources} placeholder="docs/…" noun="source" disabled={!work.allowed} />
        </Field>
      </div>
      <p className="text-xs text-muted">
        mixed asks you the questions it raises; auto drafts without asking. An approved design summary is read first.
      </p>
      <div>
        <Tip content={work.allowed ? undefined : work.reason}>
          <Button
            size="sm"
            variant="primary"
            disabled={!work.allowed}
            loading={start.isPending}
            onClick={() => start.mutate({ mode, sources: sources.length ? sources : undefined })}
          >
            {started ? 'Run Clarity again' : 'Start Clarity'}
          </Button>
        </Tip>
      </div>
    </div>
  )
}

function Documents({ status }: { status: ClarityStatus }) {
  const docs = Object.entries(status.documents)
  const running = isRunning(status.active_run?.status)
  const ready = docs.filter(([, st]) => docMeta(st).ready).length
  return (
    <section aria-labelledby="clarity-docs" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="clarity-docs" className="font-mono text-xs font-semibold tracking-wider uppercase">
          Documents
        </h3>
        <span className="font-mono text-xs tabular-nums" data-testid="docs-counter">
          {ready}/{docs.length} ready
        </span>
      </div>
      {docs.length === 0 ? (
        <p className="text-sm text-muted">No documents yet: Clarity drafts them when it runs.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-sm border border-line">
          {docs.map(([path, st]) => {
            const meta = docMeta(st, running)
            return (
              <li key={path} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="truncate font-mono text-xs">{path}</span>
                <Tip content={st === meta.label.toLowerCase() ? undefined : st}>
                  <Badge variant={meta.variant}>{meta.label}</Badge>
                </Tip>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Verdict({ status }: { status: ClarityStatus }) {
  const v = status.verdict
  return (
    <section aria-label="Verdict" className="flex flex-wrap items-center gap-2">
      <h3 className="font-mono text-xs font-semibold tracking-wider uppercase">Verdict</h3>
      {!v ? (
        <Badge variant="neutral">None yet</Badge>
      ) : (
        <>
          <Badge variant={v.result === 'PASS' ? 'positive' : 'critical'}>{v.result}</Badge>
          {v.result !== 'PASS' && <span className="font-mono text-xs">{v.incomplete} incomplete</span>}
          <span className="font-mono text-xs text-muted">{v.current ? 'current' : 'out of date: validate again'}</span>
        </>
      )}
      {status.questions.pending > 0 && (
        <Badge variant="attention" className="ml-auto">
          {status.questions.pending} question{status.questions.pending === 1 ? '' : 's'} pending
        </Badge>
      )}
    </section>
  )
}

function optionsOf(q: ClarityQuestion): string[] {
  if (q.options.length) return q.options
  return q.kind === 'approval' ? ['approve', 'reject'] : []
}

function Questions({ repo }: { repo: string }) {
  const { can, me } = useCan()
  const questions = useClarityQuestions(repo)
  const answer = useAnswerClarity(repo)
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const work = can('work', repo)
  const approve = can('approve', repo)
  const list = (questions.data ?? []).filter((q) => !q.obsolete && q.answer == null)
  if (!list.length) return null

  const filled = Object.fromEntries(Object.entries(answers).filter(([id, a]) => a.trim() && list.some((q) => q.id === id)))
  const count = Object.keys(filled).length

  return (
    <section aria-labelledby="clarity-questions" className="flex flex-col gap-3">
      <h3 id="clarity-questions" className="font-mono text-xs font-semibold tracking-wider uppercase">
        Questions ({list.length})
      </h3>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!count) return
          answer.mutate(
            { answers: filled, by: me?.name ?? '', resume: true },
            { onSuccess: () => setAnswers({}) },
          )
        }}
      >
        {list.map((q) => {
          const isApproval = q.kind === 'approval'
          const gate = isApproval ? approve : work
          const opts = optionsOf(q)
          const value = answers[q.id] ?? ''
          const set = (v: string) => setAnswers((cur) => ({ ...cur, [q.id]: v }))
          return (
            <fieldset key={q.id} className="flex flex-col gap-2 rounded-sm border border-line p-3" aria-label={`Question ${q.id}`}>
              <legend className="sr-only">{q.question}</legend>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                <span className="font-bold">{q.id}</span>
                <Badge variant={isApproval ? 'attention' : 'outline'}>{q.kind}</Badge>
                {q.document && <span className="text-muted">{q.document}</span>}
                {isApproval && q.approver && <span className="ml-auto text-muted">Approver: {q.approver}</span>}
              </div>
              <p className="text-sm">{q.question}</p>
              {q.details && q.details.length > 0 && (
                <ul className="list-disc pl-5 text-xs text-muted">
                  {q.details.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              )}
              <Tip content={gate.allowed ? undefined : gate.reason}>
                <div className="flex flex-col gap-2">
                  {opts.length > 0 && (
                    <RadioGroup
                      aria-label={`Answer to ${q.id}`}
                      value={opts.includes(value) ? value : ''}
                      onValueChange={set}
                      disabled={!gate.allowed}
                    >
                      {opts.map((o) => (
                        <RadioGroupItem
                          key={o}
                          value={o}
                          label={o}
                          description={o === q.recommended ? 'Recommended' : undefined}
                        />
                      ))}
                    </RadioGroup>
                  )}
                  {q.free_text && !isApproval && (
                    <Input
                      aria-label={opts.length ? `Or your own answer to ${q.id}` : `Answer to ${q.id}`}
                      placeholder={opts.length ? 'Or type your own answer' : 'Your answer'}
                      value={opts.includes(value) ? '' : value}
                      onChange={(e) => set(e.target.value)}
                      disabled={!gate.allowed}
                    />
                  )}
                </div>
              </Tip>
            </fieldset>
          )
        })}
        <div>
          <Tip content={work.allowed ? (count ? undefined : 'Answer at least one question') : work.reason}>
            <Button type="submit" size="sm" variant="primary" disabled={!work.allowed || !count} loading={answer.isPending}>
              Submit answers{count ? ` (${count})` : ''}
            </Button>
          </Tip>
        </div>
      </form>
    </section>
  )
}
