import { ExclamationTriangleIcon } from '@radix-ui/react-icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useId, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import { useCreateWorkItem, useEditWorkItem, useRepoSettings, useWorkflow, useWorkflows } from '@/api/queries'
import type { Engine, NewWorkItemBody, Priority, StartMode, WorkItem, WorkItemInputs, WorkItemType } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import {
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
  Switch,
  Textarea,
  Tip,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from '@/ui'
import {
  ENGINES,
  FALLBACK_INPUTS,
  NO_TEST_COMMAND,
  PIPELINE_INPUTS,
  PRIORITIES,
  START_MODES,
  TYPE_META,
  type PipelineInput,
} from './meta'

export interface WorkItemFormProps {
  repo: string
  /** Edit mode: the pending item to change (prefills the form; one Save action). */
  item?: WorkItem
}

interface Errors {
  title?: string
  spec?: string
}

/** The Create tab's form, and the edit form for a pending item. */
export function WorkItemForm({ repo, item }: WorkItemFormProps) {
  const navigate = useNavigate()
  const range = useDateRange()
  const { can } = useCan()
  const access = can('work', repo)
  const settings = useRepoSettings(repo)
  const workflows = useWorkflows(repo)
  const create = useCreateWorkItem(repo)
  const edit = useEditWorkItem(repo)
  const editing = !!item

  const [type, setType] = useState<WorkItemType>(item?.type ?? 'feature')
  const [title, setTitle] = useState(item?.title ?? '')
  const [spec, setSpec] = useState(item?.spec ?? '')
  const [engine, setEngine] = useState<Engine>(item?.engine ?? 'auto')
  const [priority, setPriority] = useState<Priority>(item?.priority ?? 'P2')
  const [startMode, setStartMode] = useState<StartMode>(item?.start_mode ?? 'manual')
  const [inputs, setInputs] = useState<WorkItemInputs>(item?.inputs ?? {})
  const [errors, setErrors] = useState<Errors>({})
  const [pending, setPending] = useState<'queue' | 'start' | 'save' | null>(null)

  const meta = TYPE_META[type]
  const workflowName = workflows.data?.find((w) => w.id === meta.workflow)?.name ?? meta.workflowName
  const definition = useWorkflow(repo, meta.workflow)
  const declared: PipelineInput[] = useMemo(() => {
    const defined = definition.data?.definition.inputs
    if (!defined) return FALLBACK_INPUTS[type]
    return PIPELINE_INPUTS.map((p) => p.key).filter((k) => k in defined)
  }, [definition.data, type])

  const noTestCommand = type === 'bug' && settings.isSuccess && !settings.data.test_command?.trim()
  const defaultEngine = settings.data?.default_engine
  const startBlocked = !access.allowed ? access.reason : noTestCommand ? NO_TEST_COMMAND : null

  function validate(): boolean {
    const next: Errors = {}
    if (!title.trim()) next.title = 'Give it a title'
    if (!spec.trim()) next.spec = 'Describe the work: the specification or acceptance criteria'
    setErrors(next)
    if (next.title) document.getElementById(titleId)?.focus()
    else if (next.spec) document.getElementById(specId)?.focus()
    return !next.title && !next.spec
  }

  function body(): Omit<NewWorkItemBody, 'start'> {
    const sent: WorkItemInputs = {}
    for (const k of declared) sent[k] = !!inputs[k]
    return {
      type,
      title: title.trim(),
      spec,
      priority,
      start_mode: startMode,
      engine,
      ...(declared.length ? { inputs: sent } : {}),
    }
  }

  const itemPath = (key: string) => projectPath(repo, `items/${encodeURIComponent(key)}`)

  async function submit(start: boolean) {
    if (!validate()) return
    setPending(start ? 'start' : 'queue')
    try {
      const created = await create.mutateAsync({ ...body(), start })
      if (created.start_error) {
        toast({ variant: 'error', title: `${created.key} created, but it didn't start`, description: created.start_error })
        navigate(itemPath(created.key))
        return
      }
      toast({ variant: 'success', title: `${created.key} created` })
      navigate(start ? itemPath(created.key) : projectPath(repo) + range.search)
    } catch {
      // The mutation cache toasts the server's detail.
    } finally {
      setPending(null)
    }
  }

  async function save() {
    if (!item || !validate()) return
    setPending('save')
    try {
      await edit.mutateAsync({ key: item.key, body: body() })
      toast({ variant: 'success', title: `${item.key} saved` })
      navigate(itemPath(item.key))
    } catch {
      // Toasted by the mutation cache.
    } finally {
      setPending(null)
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (editing) void save()
    else if (!startBlocked) void submit(true)
  }

  const uid = useId()
  const titleId = `title-${uid}`
  const specId = `spec-${uid}`
  const busy = pending !== null

  return (
    <form noValidate onSubmit={onSubmit} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <div className="flex min-w-0 flex-col gap-6">
        <div className="flex flex-col gap-2">
          <span id={`type-${uid}`} className="font-mono text-xs font-semibold text-ink">
            Type
          </span>
          <ToggleGroup
            aria-labelledby={`type-${uid}`}
            value={type}
            onValueChange={(v) => setType(v as WorkItemType)}
            className="self-start"
          >
            <ToggleGroupItem value="feature">Feature</ToggleGroupItem>
            <ToggleGroupItem value="bug">Bug</ToggleGroupItem>
          </ToggleGroup>
          <TypeHelper type={type} workflowName={workflowName} />
        </div>

        {noTestCommand && <NoTestCommandCallout repo={repo} />}

        <Field label="Title" required error={errors.title} id={titleId}>
          <Input
            value={title}
            onChange={(e) => {
              setTitle(e.target.value)
              if (errors.title) setErrors((x) => ({ ...x, title: undefined }))
            }}
            placeholder={type === 'feature' ? 'Password reset by email' : 'Checkout crashes when the cart is empty'}
            autoComplete="off"
          />
        </Field>

        <Field
          label="Specification / Acceptance Criteria"
          required
          error={errors.spec}
          id={specId}
          hint="Sent as inputs.spec. Markdown is fine: what to build, the constraints, how to tell it's done."
        >
          <Textarea
            value={spec}
            onChange={(e) => {
              setSpec(e.target.value)
              if (errors.spec) setErrors((x) => ({ ...x, spec: undefined }))
            }}
            rows={16}
            className="min-h-80 leading-relaxed"
            placeholder={
              type === 'feature'
                ? '## Goal\n\n## Acceptance criteria\n- …'
                : '## Steps to reproduce\n\n## Expected\n\n## Actual'
            }
          />
        </Field>
      </div>

      <div className="flex flex-col gap-6">
        <Panel title="Execution parameters" bodyClassName="flex flex-col gap-5">
          <Field label="Coding Agent">
            <Select value={engine} onValueChange={(v) => setEngine(v as Engine)}>
              <SelectTrigger />
              <SelectContent>
                {ENGINES.map((e) => (
                  <SelectItem key={e.value} value={e.value}>
                    {e.value === 'auto' && defaultEngine ? `auto (Project default: ${defaultEngine})` : e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field label="Priority">
            <Select value={priority} onValueChange={(v) => setPriority(v as Priority)}>
              <SelectTrigger />
              <SelectContent>
                {PRIORITIES.map((p) => (
                  <SelectItem key={p.value} value={p.value}>
                    {p.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <fieldset className="flex flex-col gap-2">
            <legend id={`start-${uid}`} className="mb-2 font-mono text-xs font-semibold text-ink">
              Start mode
            </legend>
            <RadioGroup
              aria-labelledby={`start-${uid}`}
              value={startMode}
              onValueChange={(v) => setStartMode(v as StartMode)}
            >
              {START_MODES.map((m) => (
                <RadioGroupItem key={m.value} value={m.value} label={m.label} description={m.description} />
              ))}
            </RadioGroup>
          </fieldset>

          <fieldset className="flex flex-col gap-3 border-t border-line pt-4">
            <legend className="sr-only">Pipeline inputs</legend>
            <p aria-hidden className="font-mono text-xs font-semibold text-ink">
              Pipeline inputs
            </p>
            {declared.length === 0 ? (
              <p className="text-xs text-muted">
                The <span className="font-mono">{meta.workflow}</span> workflow takes no switches.
              </p>
            ) : (
              PIPELINE_INPUTS.filter((p) => declared.includes(p.key)).map((p) => (
                <Field key={p.key} inline label={p.key} hint={p.description}>
                  <Switch
                    checked={!!inputs[p.key]}
                    onCheckedChange={(on) => setInputs((x) => ({ ...x, [p.key]: on }))}
                  />
                </Field>
              ))
            )}
          </fieldset>
        </Panel>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5 lg:col-span-2">
        {editing ? (
          <Tip content={access.allowed ? undefined : (access.reason ?? undefined)}>
            <Button type="submit" variant="primary" loading={pending === 'save'} disabled={!access.allowed || busy}>
              Save changes
            </Button>
          </Tip>
        ) : (
          <>
            <Tip content={access.allowed ? undefined : (access.reason ?? undefined)}>
              <Button
                variant="secondary"
                loading={pending === 'queue'}
                disabled={!access.allowed || busy}
                onClick={() => void submit(false)}
              >
                Create &amp; Queue
              </Button>
            </Tip>
            <Tip content={startBlocked ?? undefined}>
              <Button type="submit" variant="primary" loading={pending === 'start'} disabled={!!startBlocked || busy}>
                Create &amp; Start Run
              </Button>
            </Tip>
          </>
        )}
      </div>
    </form>
  )
}

/** Branch label and workflow for the chosen type, crossfading on change. */
function TypeHelper({ type, workflowName }: { type: WorkItemType; workflowName: string }) {
  const reduce = useReducedMotion()
  const meta = TYPE_META[type]
  return (
    <div className="min-h-10" aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={type}
          data-testid="type-helper"
          initial={reduce ? false : { opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? undefined : { opacity: 0, y: -2 }}
          transition={{ duration: 0.15, ease: [0.4, 0, 0.2, 1] }}
          className="text-xs text-muted"
        >
          Branch label <code className="rounded-sm bg-neutral-tint px-1 font-mono text-ink">{meta.prefix}</code> ·
          workflow <span className="font-semibold text-ink">{workflowName}</span>{' '}
          <span className="font-mono">({meta.workflow})</span>
          <br />
          Branches follow compose&apos;s <span className="font-mono">NNN-name</span> scheme; the prefix is a label.
        </motion.p>
      </AnimatePresence>
    </div>
  )
}

function NoTestCommandCallout({ repo }: { repo: string }) {
  return (
    <div
      role="note"
      className="flex items-start gap-3 rounded-sm border border-attention-ink/30 bg-attention-tint px-4 py-3 text-sm text-attention-ink"
    >
      <ExclamationTriangleIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <p>
        {NO_TEST_COMMAND}.{' '}
        <Link to={projectPath(repo, 'settings')} className="font-mono text-xs font-semibold underline underline-offset-2">
          Repo settings
        </Link>
      </p>
    </div>
  )
}
