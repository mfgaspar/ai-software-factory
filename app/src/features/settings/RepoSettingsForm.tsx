import { useState, type FormEvent } from 'react'
import { useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import { usePutRepoSettings, useRepoSettings } from '@/api/queries'
import type { Engine, RepoSettings, RepoSettingsBody } from '@/api/types'
import { Button, Field, Input, Panel, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Skeleton, Tip, toast } from '@/ui'
import { Notice } from './MembersPanel'

const ENGINES: Engine[] = ['auto', 'claude', 'copilot']

interface Draft {
  test_command: string
  allowed_tools: string
  default_engine: Engine
}

const toDraft = (s: RepoSettings): Draft => ({
  test_command: s.test_command ?? '',
  allowed_tools: s.allowed_tools ?? '',
  default_engine: s.default_engine,
})

/** Comma-separated, tidied: `Read, Edit ,Bash` → `Read,Edit,Bash`. */
const tidyTools = (s: string) =>
  s
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
    .join(',')

/** Only the fields that changed; an emptied test command is sent as null (clears it). */
export function changedFields(saved: RepoSettings, draft: Draft): RepoSettingsBody {
  const body: RepoSettingsBody = {}
  const cmd = draft.test_command.trim()
  if (cmd !== (saved.test_command ?? '')) body.test_command = cmd || null
  const tools = tidyTools(draft.allowed_tools)
  if (tools !== tidyTools(saved.allowed_tools ?? '')) body.allowed_tools = tools
  if (draft.default_engine !== saved.default_engine) body.default_engine = draft.default_engine
  return body
}

export function RepoSettingsForm({ repo }: { repo: string }) {
  const settings = useRepoSettings(repo)
  if (settings.isError) {
    return (
      <Panel title="Project settings">
        <p role="alert" className="font-mono text-sm text-critical-ink">
          {errorMessage(settings.error)}
        </p>
      </Panel>
    )
  }
  if (!settings.data) return <Skeleton className="h-72" />
  // Remount when the saved values change so the form starts from them.
  return <Form key={JSON.stringify(settings.data)} repo={repo} saved={settings.data} />
}

function Form({ repo, saved }: { repo: string; saved: RepoSettings }) {
  const { can } = useCan()
  const allowed = can('repo_settings', repo)
  const put = usePutRepoSettings(repo)
  const [draft, setDraft] = useState<Draft>(() => toDraft(saved))
  const body = changedFields(saved, draft)
  const dirty = Object.keys(body).length > 0
  const disabled = !allowed.allowed

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty) return
    put.mutate(body, { onSuccess: () => toast({ variant: 'success', title: 'Saved the project settings' }) })
  }

  return (
    <div className="flex flex-col gap-4">
      {disabled && allowed.reason && <Notice>{allowed.reason}</Notice>}
      <Panel title="Project settings">
        <form onSubmit={submit} className="flex max-w-[640px] flex-col gap-5">
          <Field
            label="Test command"
            hint={
              saved.test_command
                ? 'Runs to check a bug fix. Empty it to clear it.'
                : 'Needed before a bug can start: the command that runs the tests.'
            }
          >
            <Input
              value={draft.test_command}
              placeholder="npm test"
              disabled={disabled}
              onChange={(e) => setDraft({ ...draft, test_command: e.target.value })}
            />
          </Field>
          <Field label="Allowed tools" hint="Comma-separated tool names the engine may use in this project's runs. Empty: the engine's defaults.">
            <Input
              value={draft.allowed_tools}
              placeholder="Read,Edit,Bash(npm test:*)"
              disabled={disabled}
              onChange={(e) => setDraft({ ...draft, allowed_tools: e.target.value })}
            />
          </Field>
          <Field label="Default engine" hint="For work items whose engine is auto.">
            <Select
              value={draft.default_engine}
              onValueChange={(v) => setDraft({ ...draft, default_engine: v as Engine })}
              disabled={disabled}
            >
              <SelectTrigger className="w-60">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ENGINES.map((e) => (
                  <SelectItem key={e} value={e}>
                    {e}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {put.isError && (
            <p role="alert" className="rounded-sm bg-critical-surface px-3 py-2 font-mono text-xs text-critical-ink">
              {errorMessage(put.error)}
            </p>
          )}
          <div className="flex items-center gap-3 border-t border-line pt-4">
            <Tip content={disabled ? (allowed.reason ?? undefined) : undefined}>
              <Button type="submit" variant="primary" disabled={disabled || !dirty} loading={put.isPending}>
                Save
              </Button>
            </Tip>
            <Button variant="ghost" disabled={disabled || !dirty} onClick={() => setDraft(toDraft(saved))}>
              Reset
            </Button>
            {dirty && <span className="font-mono text-xs text-muted">Changes: {Object.keys(body).join(', ')}</span>}
          </div>
        </form>
      </Panel>
    </div>
  )
}
