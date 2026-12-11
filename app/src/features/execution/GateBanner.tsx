import { useEffect, useState } from 'react'
import { useCan } from '@/api/access'
import { useGateWorkItem, useItemFileContent } from '@/api/queries'
import type { RunEvent, RunWaiting, StepChanges, WorkItem } from '@/api/types'
import { FileViewer } from '@/features/files/FileViewer'
import { DEFAULT_GATE_OPTIONS, gateChoiceLabel, gateChoices } from '@/api/workItemActions'
import { cn } from '@/lib/cn'
import { tourTarget } from '@/features/advisory/tour/target'
import { Badge, Button, Checkbox, Eyebrow, Field, Textarea, Tip, toast } from '@/ui'
import { messagesFor } from './logLines'
import { gateDocPath, gateKind } from './gateKind'
import { allCards, previousCommand, type StepGroup } from './pipeline'

/** What the gate review shows: the gate, its subject step's messages and changed files. */
export function gateContext(
  item: WorkItem,
  waiting: RunWaiting | null | undefined,
  groups: StepGroup[],
  events: RunEvent[],
  changesByExec: Map<string, StepChanges>,
) {
  const stepId = item.waiting_for?.step_id ?? waiting?.step_id ?? null
  const card = stepId ? (allCards(groups).find((c) => c.id === stepId) ?? null) : null
  const subject = stepId ? previousCommand(groups, stepId) : null
  const execIds = subject?.execs.map((e) => e.exec_id) ?? []
  const lastGateEvent = [...events].reverse().find((e) => e.type === 'gate_waiting' && e.step_id === stepId)
  const message =
    waiting?.message ??
    (lastGateEvent?.type === 'gate_waiting' ? lastGateEvent.message : null) ??
    card?.gate?.message ??
    item.reason
  const known =
    waiting?.options ?? (lastGateEvent?.type === 'gate_waiting' ? lastGateEvent.options : null) ?? card?.gate?.options
  const options = known?.length ? known : DEFAULT_GATE_OPTIONS
  const kind = gateKind(stepId)
  const changes = execIds.map((id) => changesByExec.get(id)).filter((c): c is StepChanges => !!c)
  return {
    stepId,
    kind,
    docPath: gateDocPath(kind, changes.flatMap((c) => c.files), message),
    message,
    options,
    skills: waiting?.skills,
    skillsLoading: waiting === undefined,
    /** From the workflow definition; null (no badge) until it is known. */
    onReject: card?.gate?.onReject ?? null,
    subject,
    messages: messagesFor(events, execIds),
    changes,
  }
}

export type GateContext = ReturnType<typeof gateContext>

/** `# compose-clarify Q&A Diff`: the subject step's file changes on the dark canvas. */
export function QaDiff({
  ctx,
  repo,
  itemKey,
  className,
}: {
  ctx: GateContext
  repo: string
  itemKey: string
  className?: string
}) {
  const [open, setOpen] = useState<string | null>(null)
  const content = useItemFileContent(repo, itemKey, open)
  const files = ctx.changes.flatMap((c) => c.files)
  const name = ctx.subject?.command ?? ctx.subject?.id ?? 'step'
  return (
    <div className={cn('rounded-sm bg-canvas p-3 font-mono text-xs leading-relaxed', className)}>
      <p className="text-term-system"># {name} {ctx.kind.clarify ? 'Q&A Diff' : 'changes'}</p>
      {files.length === 0 ? (
        <p className="text-term-system">No files changed.</p>
      ) : (
        <ul>
          {files.map((f, i) => (
            <li key={`${f.path}-${i}`} className="flex gap-3">
              <span className="w-3 text-term-tool">{f.status}</span>
              <button
                type="button"
                aria-label={`Open ${f.path}`}
                title={f.path}
                onClick={() => setOpen(f.path)}
                className="min-w-0 flex-1 truncate text-left text-term-text underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-term-text"
              >
                {f.path}
              </button>
              <span className="text-term-result tabular-nums">+{f.added}</span>
              <span className="text-term-error tabular-nums">−{f.removed}</span>
            </li>
          ))}
        </ul>
      )}
      <FileViewer path={open} content={content} onClose={() => setOpen(null)} />
    </div>
  )
}

/** The document under review as a link that opens it in the viewer. */
export function ReviewDocLink({ ctx, repo, itemKey }: { ctx: GateContext; repo: string; itemKey: string }) {
  const [open, setOpen] = useState<string | null>(null)
  const content = useItemFileContent(repo, itemKey, open)
  if (!ctx.docPath) return null
  return (
    <div>
      <Button variant="secondary" size="sm" onClick={() => setOpen(ctx.docPath)}>
        Open {ctx.docPath.split('/').pop()} to review the {ctx.kind.title.toLowerCase()}
      </Button>
      <FileViewer path={open} content={content} onClose={() => setOpen(null)} />
    </div>
  )
}

/** The step's messages: Q&A for clarify gates, the step's summary for the others. */
export function Resolutions({ ctx }: { ctx: GateContext }) {
  if (!ctx.messages.length) {
    return <p className="text-sm text-muted">The step left no summary. Read the changed files before you decide.</p>
  }
  if (!ctx.kind.clarify) {
    // Only the step's closing message summarises the result; earlier ones are working chatter.
    return <p className="rounded-sm border border-line bg-card p-3 text-sm whitespace-pre-wrap">{ctx.messages[ctx.messages.length - 1]}</p>
  }
  return (
    <ol className="flex flex-col gap-2">
      {ctx.messages.map((m, i) => (
        <li key={i} className="flex gap-3 rounded-sm border border-line bg-card p-3">
          <span className="font-mono text-xs font-bold text-muted">Q{i + 1}</span>
          <p className="min-w-0 flex-1 text-sm whitespace-pre-wrap">{m}</p>
        </li>
      ))}
    </ol>
  )
}

/** Approve / reject the waiting gate with an optional note (the hook other views share). */
export function useGateDecision(repo: string, itemKey: string, onDecided?: () => void, runId?: string | null) {
  const { can } = useCan()
  const approve = can('approve', repo)
  const gate = useGateWorkItem(repo)
  const [note, setNote] = useState('')
  const [pending, setPending] = useState<string | null>(null)
  const [selectedSkills, setSelectedSkills] = useState<string[]>([])
  useEffect(() => setSelectedSkills([]), [itemKey, runId])
  const decide = (choice: string, skills?: string[]) => {
    setPending(choice)
    gate.mutate(
      { key: itemKey, choice, note: note.trim() || undefined, selected_skills: skills },
      {
        onSuccess: () => {
          toast({
            title: choice === 'approve' ? 'Approved: planning starts' : `Answered: ${choice}`,
            description: itemKey,
            variant: 'success',
          })
          setNote('')
          onDecided?.()
        },
        onSettled: () => setPending(null),
      },
    )
  }
  return { approve, note, setNote, decide, selectedSkills, setSelectedSkills, pending, busy: gate.isPending }
}

export type GateDecision = ReturnType<typeof useGateDecision>

/** Reject (Abort) and Approve & Plan, disabled with the role reason. */
export function GateButtons({
  decision, options, skills, skillsGate = false, fullWidth = false,
}: {
  decision: GateDecision
  options: string[]
  skills?: GateContext['skills']
  skillsGate?: boolean
  fullWidth?: boolean
}) {
  const { approve, decide, pending, busy } = decision
  const reason = approve.reason ?? undefined
  const { approve: yes, reject: no } = gateChoices(options)
  const selected = skillsGate
    ? decision.selectedSkills.filter((pkg) => skills?.some((skill) => skill.package === pkg))
    : []
  return (
    <div className={cn('flex gap-3', fullWidth && 'grid grid-cols-2')} {...tourTarget('gate-buttons')}>
      {no && (
        <Tip content={reason}>
          <Button
            variant={skillsGate ? 'secondary' : 'danger'}
            fullWidth={fullWidth}
            disabled={!approve.allowed || (busy && pending !== no)}
            loading={pending === no}
            onClick={() => decide(no)}
          >
            {skillsGate ? 'Skip installation' : gateChoiceLabel(no)}
          </Button>
        </Tip>
      )}
      <Tip content={reason}>
        <Button
          variant="primary"
          fullWidth={fullWidth}
          disabled={!approve.allowed || (skillsGate && selected.length === 0) || (busy && pending !== yes)}
          loading={pending === yes}
          onClick={() => decide(yes, skillsGate ? selected : undefined)}
        >
          {skillsGate ? `Approve install (${selected.length})` : gateChoiceLabel(yes)}
        </Button>
      </Tip>
    </div>
  )
}

export function SkillsReview({ ctx, decision }: { ctx: GateContext; decision: GateDecision }) {
  const skills = ctx.skills
  if (!skills?.length) {
    return (
      <p role="status" className="text-sm text-attention-ink">
        {ctx.skillsLoading
          ? 'Loading eligible skills for review…'
          : skills
            ? 'No eligible skills are available to install.'
            : 'Skill suggestions are unavailable. Refresh the run before approving installation.'}
      </p>
    )
  }
  const selected = decision.selectedSkills.filter((pkg) => skills.some((skill) => skill.package === pkg))
  return (
    <div className="mt-4 flex flex-col gap-3" {...tourTarget('gate-review')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="font-mono text-xs font-semibold">{selected.length} of {skills.length} selected</p>
        <div className="flex gap-3">
          <Button size="sm" variant="tertiary" disabled={!decision.approve.allowed} onClick={() => decision.setSelectedSkills(skills.map((s) => s.package))}>Select all</Button>
          <Button size="sm" variant="tertiary" disabled={!decision.approve.allowed || selected.length === 0} onClick={() => decision.setSelectedSkills([])}>Clear all</Button>
        </div>
      </div>
      <ul className="flex flex-col gap-2">
        {skills.map((skill) => {
          const [owner, repo] = skill.package.split('@')[0].split('/')
          return (
            <li key={skill.package} className="rounded-sm border border-line bg-card p-3">
              <Field label={skill.package.split('@')[1] ?? skill.package} inline>
                <Checkbox
                  checked={selected.includes(skill.package)}
                  disabled={!decision.approve.allowed}
                  onCheckedChange={(checked) => decision.setSelectedSkills(
                    checked
                      ? [...selected, skill.package]
                      : selected.filter((pkg) => pkg !== skill.package),
                  )}
                />
              </Field>
              <p className="mt-2 text-sm">{skill.description || 'No description supplied; inspect the source before installing.'}</p>
              <a
                href={owner && repo ? `https://github.com/${owner}/${repo}` : undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block font-mono text-xs text-info-ink underline underline-offset-2"
              >
                {skill.package} · View source
              </a>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** Screen 4b: the gate review banner (desktop). */
export function GateBanner({
  ctx,
  decision,
  repo,
  itemKey,
}: {
  ctx: GateContext
  decision: GateDecision
  repo: string
  itemKey: string
}) {
  return (
    <section
      aria-label="Gate review"
      className="rounded-sm border border-attention-ink bg-attention-tint p-4 md:p-5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Eyebrow as="h2">Needs your decision</Eyebrow>
        <Badge variant="outline" className="bg-card">
          {ctx.stepId}
        </Badge>
        <Badge variant="outline" className="bg-card">
          type: gate
        </Badge>
        {ctx.onReject && <Badge variant="attention">on_reject: {ctx.onReject}</Badge>}
        {ctx.options.length > 0 && (
          <span className="font-mono text-xs text-attention-ink">options: {ctx.options.join(' · ')}</span>
        )}
      </div>
      {ctx.stepId === 'skills-gate' ? (
        <>
          <p className="mt-3 text-sm">Review the suggested skills. Only checked skills will be installed into this worktree.</p>
          <SkillsReview ctx={ctx} decision={decision} />
        </>
      ) : (
        <>
          {ctx.message && <p className="mt-3 text-base">{ctx.message}</p>}
          <div className="mt-4 grid gap-4 lg:grid-cols-2" {...tourTarget('gate-review')}>
            <div className="flex flex-col gap-2">
              <p className="font-mono text-xs font-semibold uppercase">
                {ctx.kind.clarify ? 'Clarifications & proposed resolutions' : `${ctx.kind.title} summary`}
              </p>
              <ReviewDocLink ctx={ctx} repo={repo} itemKey={itemKey} />
              <Resolutions ctx={ctx} />
            </div>
            <QaDiff ctx={ctx} repo={repo} itemKey={itemKey} className="self-start" />
          </div>
        </>
      )}
      <div className="mt-4 flex flex-col gap-4 lg:flex-row lg:items-end">
        <div className="flex flex-1 flex-col" {...tourTarget('gate-note')}>
          <Field label={ctx.stepId === 'skills-gate' ? 'Decision note' : ctx.kind.noteLabel} hint="Optional. Goes in the audit trail.">
            <Textarea
              rows={2}
              value={decision.note}
              onChange={(e) => decision.setNote(e.target.value)}
              disabled={!decision.approve.allowed}
              className="bg-card"
            />
          </Field>
        </div>
        <GateButtons decision={decision} options={ctx.options} skills={ctx.skills} skillsGate={ctx.stepId === 'skills-gate'} />
      </div>
    </section>
  )
}
