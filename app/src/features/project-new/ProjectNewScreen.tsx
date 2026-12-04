import { ArrowRightIcon } from '@radix-ui/react-icons'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useState, type FormEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import { useAddRepo, useClarity, useRepo } from '@/api/queries'
import type { AddRepoBody } from '@/api/types'
import { medium } from '@/lib/motion'
import { projectPath } from '@/shell/format'
import { Page } from '@/shell/Page'
import { useIsMobile } from '@/shell/useIsMobile'
import {
  Badge,
  Button,
  Eyebrow,
  Field,
  Input,
  Switch,
  Textarea,
  Tip,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from '@/ui'
import { BrainstormPanel } from './BrainstormPanel'
import { ChipInput } from './ChipInput'
import { ClarityPanel } from './ClarityPanel'
import { clarityGate } from './clarity'
import { useProjectMeta } from './projectMeta'
import { StepTransition, WizardOnMobile, WizardSteps } from './WizardSteps'

type Target = 'path' | 'url'

/** Screen 1: new project, metadata and Clarity (/new-project, `?repo=` resumes one). */
export function ProjectNewScreen() {
  const mobile = useIsMobile()
  if (mobile) return <WizardOnMobile />
  return <ProjectNew />
}

function ProjectNew() {
  const [params, setParams] = useSearchParams()
  const repoName = params.get('repo') ?? undefined
  const navigate = useNavigate()
  const { can } = useCan()
  const repo = useRepo(repoName)
  const exists = !!repoName && !!repo.data
  const { meta, update, adopt } = useProjectMeta(repoName)
  const addRepo = useAddRepo()
  const clarity = useClarity(exists ? repoName : undefined)
  const reduce = useReducedMotion()

  const [name, setName] = useState('')
  const [target, setTarget] = useState<Target>('path')
  const [path, setPath] = useState('')
  const [url, setUrl] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [targetError, setTargetError] = useState<string | null>(null)

  const admin = can('admin')
  const gate = clarityGate(clarity.data)

  const create = (e: FormEvent) => {
    e.preventDefault()
    if (exists || addRepo.isPending) return
    const n = name.trim()
    const t = (target === 'path' ? path : url).trim()
    setNameError(n ? null : 'Give the project a name')
    setTargetError(t ? null : target === 'path' ? 'Give the path of the repo on the server' : 'Give the git URL to clone')
    if (!n || !t) return
    const body: AddRepoBody = target === 'path' ? { path: t, name: n } : { url: t, name: n }
    addRepo.mutate(body, {
      onSuccess: (created) => {
        adopt(created.name)
        toast({ variant: 'success', title: `Project ${created.name} created` })
        setParams({ repo: created.name }, { replace: true })
      },
    })
  }

  const forwardLabel = meta.clarity ? 'Continue to Backlog Sync' : 'Skip Clarity & Continue'
  const forwardReason = !exists
    ? 'Create the project first'
    : meta.clarity && !gate.open
      ? (gate.missing ?? undefined)
      : undefined
  const forwardDisabled = !!forwardReason

  const saveAndExit = () => {
    navigate(exists && repoName ? projectPath(repoName) : '/')
  }

  return (
    <Page fill className="desk:overflow-y-auto">
      <StepTransition step="1">
        <div className="flex flex-col gap-8">
          <header className="flex flex-col gap-4">
            <WizardSteps current={1} />
            <div className="flex flex-col gap-2">
              <Eyebrow>New project</Eyebrow>
              <h1 className="text-display font-semibold">
                {exists ? repo.data?.name : 'Set up a project.'}
              </h1>
              <p className="max-w-2xl text-muted">
                A project is a repo on the compose server. Register it, then build its clarity foundation with the
                architect agent before syncing the backlog.
              </p>
            </div>
          </header>

          {repoName && repo.isError && (
            <p role="alert" className="font-mono text-sm text-critical-ink">
              Can’t open {repoName}: {errorMessage(repo.error)}
            </p>
          )}

          <div className="grid gap-6 lg:grid-cols-[minmax(300px,360px)_1fr]">
            {/* Metadata column */}
            <form onSubmit={create} className="flex flex-col gap-5" aria-label="Project details" noValidate>
              <Field label="Project Name" required={!exists} error={nameError} hint={exists ? undefined : 'Becomes the repo name on the server'}>
                <Input
                  value={exists ? (repo.data?.name ?? '') : name}
                  readOnly={exists}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="billing-engine-v2"
                  autoComplete="off"
                />
              </Field>

              <div className="flex flex-col gap-2">
                <span id="target-label" className="font-mono text-xs font-semibold">
                  Repository Target
                </span>
                {exists ? (
                  <p className="rounded-control border border-line bg-paper px-4 py-3 font-mono text-xs break-all">
                    {repo.data?.origin_url ?? repo.data?.path}
                  </p>
                ) : (
                  <>
                    <ToggleGroup
                      aria-labelledby="target-label"
                      value={target}
                      onValueChange={(v) => setTarget(v as Target)}
                      className="self-start"
                    >
                      <ToggleGroupItem value="path">Existing path</ToggleGroupItem>
                      <ToggleGroupItem value="url">Git URL</ToggleGroupItem>
                    </ToggleGroup>
                    {target === 'path' ? (
                      <Field label="Path on the server" error={targetError} hint="A git repo on the server machine, not this computer">
                        <Input value={path} onChange={(e) => setPath(e.target.value)} placeholder="/srv/repos/billing-engine-v2" />
                      </Field>
                    ) : (
                      <Field label="Git URL" error={targetError} hint="The server clones it">
                        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/acme/billing-engine-v2.git" />
                      </Field>
                    )}
                  </>
                )}
              </div>

              <Field label="Stack Tags" hint="Enter or comma adds a tag. Kept on this device only.">
                <ChipInput value={meta.tags} onChange={(tags) => update({ tags })} placeholder="python, fastapi…" noun="tag" />
              </Field>

              <Field label="Project Description" hint="Kept on this device only.">
                <Textarea
                  rows={4}
                  value={meta.description}
                  onChange={(e) => update({ description: e.target.value })}
                  placeholder="What the project is for"
                />
              </Field>

              {!exists && (
                <div className="flex flex-col gap-2">
                  <Tip content={admin.allowed ? undefined : admin.reason}>
                    <Button type="submit" variant="primary" disabled={!admin.allowed} loading={addRepo.isPending}>
                      Create project
                    </Button>
                  </Tip>
                  {addRepo.isError && (
                    <p role="alert" className="font-mono text-xs text-critical-ink">
                      {errorMessage(addRepo.error)}
                    </p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-2 rounded-sm border border-line bg-card p-4">
                <Field label="Enable Clarity" inline>
                  <Switch checked={meta.clarity} onCheckedChange={(clarity) => update({ clarity })} />
                </Field>
                <p className="text-xs text-muted">
                  Brainstorm the design and build a validated clarity foundation (compose’s documents) before any
                  feature work. Off: features build on a guessed constitution.
                </p>
              </div>
            </form>

            {/* Clarity workspace */}
            <AnimatePresence mode="wait" initial={false}>
              {meta.clarity ? (
                <motion.div
                  key="on"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, height: 0 }}
                  transition={reduce ? { duration: 0 } : medium}
                  className="min-w-0 overflow-hidden"
                  data-testid="clarity-workspace"
                >
                  {exists && repoName ? (
                    <div className="grid gap-4 xl:grid-cols-2">
                      <BrainstormPanel repo={repoName} />
                      <ClarityPanel repo={repoName} />
                    </div>
                  ) : (
                    <div className="grid h-full min-h-[320px] gap-4 opacity-60 xl:grid-cols-2" aria-label="Clarity workspace (after the project exists)">
                      <Placeholder title="Brainstorm" text="Create the project to talk to the architect agent." />
                      <Placeholder title="Clarity" text="Documents, verdict and questions appear once the project exists." />
                    </div>
                  )}
                </motion.div>
              ) : (
                <motion.div
                  key="off"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 0.6 }}
                  exit={{ opacity: 0 }}
                  transition={reduce ? { duration: 0 } : medium}
                  className="flex min-h-24 items-center self-start rounded-sm border border-dashed border-line-strong bg-paper-2 px-6 py-5"
                  data-testid="clarity-collapsed"
                >
                  <p className="text-sm text-muted">
                    <Badge variant="neutral" className="mr-2">Clarity off</Badge>
                    The project continues with its metadata alone. You can run Clarity later from the CLI or here.
                  </p>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <footer className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-5">
            <Button variant="secondary" onClick={saveAndExit}>
              Save &amp; Exit
            </Button>
            <Tip content={forwardReason}>
              <Button
                variant="primary"
                disabled={forwardDisabled}
                onClick={() => repoName && navigate(projectPath(repoName, 'setup'))}
              >
                {forwardLabel} <ArrowRightIcon />
              </Button>
            </Tip>
          </footer>
        </div>
      </StepTransition>
    </Page>
  )
}

function Placeholder({ title, text }: { title: string; text: string }) {
  return (
    <section className="flex flex-col gap-2 rounded-sm border border-dashed border-line-strong p-6">
      <Eyebrow as="h2">{title}</Eyebrow>
      <p className="text-sm text-muted">{text}</p>
    </section>
  )
}

export default ProjectNewScreen
