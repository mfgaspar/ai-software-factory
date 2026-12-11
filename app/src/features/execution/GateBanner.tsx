import { useEffect, useState } from 'react'
import { useCan } from '@/api/access'
import { useGateWorkItem } from '@/api/queries'
import { gateChoiceLabel, gateChoices } from '@/api/workItemActions'
import { cn } from '@/lib/cn'
import { tourTarget } from '@/features/advisory/tour/target'
import { Badge, Button, Checkbox, Eyebrow, Field, Textarea, Tip, toast } from '@/ui'
import { GateReviewDetails, type GateContext } from './GateReviewDetails'

export { gateContext, QaDiff, Resolutions, ReviewDocLink, type GateContext } from './GateReviewDetails'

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
          <GateReviewDetails ctx={ctx} repo={repo} itemKey={itemKey} />
        </>
      )}
      <div className="mt-4 flex flex-col gap-4">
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
        <div className="self-end">
          <GateButtons decision={decision} options={ctx.options} skills={ctx.skills} skillsGate={ctx.stepId === 'skills-gate'} />
        </div>
      </div>
    </section>
  )
}
