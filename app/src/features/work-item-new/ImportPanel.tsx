import { InfoCircledIcon, MagnifyingGlassIcon, ReloadIcon } from '@radix-ui/react-icons'
import { useEffect, useId, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useCan } from '@/api/access'
import { errorMessage } from '@/api/client'
import { useBacklog, useBacklogProviders, useImportWorkItems, useWorkflows } from '@/api/queries'
import type { BacklogProvider, StartMode } from '@/api/types'
import { useDateRange } from '@/shell/dateRange'
import { projectPath } from '@/shell/format'
import {
  Badge,
  Button,
  Checkbox,
  EmptyState,
  Field,
  Input,
  Panel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  Skeleton,
  TBody,
  THead,
  Table,
  Td,
  Th,
  Tip,
  ToggleGroup,
  ToggleGroupItem,
  Tr,
  toast,
} from '@/ui'
import { NOT_CONNECTED, noBacklog, PROVIDERS, START_MODES, TYPE_META } from './meta'

/** The Import tab: the repo's upstream backlog (sample data when the server has it on), multi-select, import to the queue. */
export function ImportPanel({ repo }: { repo: string }) {
  const navigate = useNavigate()
  const range = useDateRange()
  const { can } = useCan()
  const access = can('work', repo)
  const [provider, setProvider] = useState<BacklogProvider>('jira')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [startMode, setStartMode] = useState<StartMode>('manual')
  const providers = useBacklogProviders(repo)
  useEffect(() => {
    if (providers.data?.length && !providers.data.some((p) => p.id === provider)) {
      setProvider(providers.data[0].id)
    }
  }, [provider, providers.data])
  const backlog = useBacklog(repo, provider)
  const workflows = useWorkflows(repo)
  const importItems = useImportWorkItems(repo)
  const uid = useId()

  const providerMeta = providers.data?.find((p) => p.id === provider)
  const providerTitle =
    providerMeta?.kind === 'webhook'
      ? `Web hooks · ${providerMeta.name}`
      : PROVIDERS.find((p) => p.value === provider)?.short ?? providerMeta?.name ?? provider
  const providerOptions =
    providers.data ??
    PROVIDERS.map((p) => ({ id: p.value, name: p.label, kind: 'provider' as const, sample: false }))
  const items = useMemo(() => backlog.data?.items ?? [], [backlog.data])
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((i) => i.source_key.toLowerCase().includes(q) || i.title.toLowerCase().includes(q))
  }, [items, query])

  const visibleSelected = visible.filter((i) => selected.has(i.source_key)).length
  const allState: boolean | 'indeterminate' =
    visible.length > 0 && visibleSelected === visible.length ? true : visibleSelected > 0 ? 'indeterminate' : false

  const workflowName = (id: string) => workflows.data?.find((w) => w.id === id)?.name ?? id

  function toggle(key: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allState === true) visible.forEach((i) => next.delete(i.source_key))
      else visible.forEach((i) => next.add(i.source_key))
      return next
    })
  }

  function switchProvider(p: BacklogProvider) {
    setProvider(p)
    setSelected(new Set())
  }

  async function runImport() {
    // Keep the backlog's order, not the click order.
    const keys = items.map((i) => i.source_key).filter((k) => selected.has(k))
    try {
      const created = await importItems.mutateAsync({ provider, source_keys: keys, start_mode: startMode })
      const n = created.length
      toast({ variant: 'success', title: `Imported ${n} ${n === 1 ? 'item' : 'items'}` })
      navigate(projectPath(repo) + range.search)
    } catch {
      // The mutation cache toasts the server's detail.
    }
  }

  const count = selected.size
  const importBlocked = !access.allowed ? access.reason : null

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <ToggleGroup
          aria-label="Upstream tracker"
          value={provider}
          onValueChange={(v) => switchProvider(v as BacklogProvider)}
        >
          {providerOptions.map((p) => (
            <ToggleGroupItem key={p.id} value={p.id}>
              {p.kind === 'webhook' ? `Web hooks · ${p.name}` : p.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="relative w-full sm:w-72">
          <MagnifyingGlassIcon aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" />
          <Input
            type="search"
            aria-label="Search issues"
            placeholder="Search by key or title"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      <Panel
        flush
        title={
          <span data-testid="board">
            {providerTitle} · {backlog.data?.board ?? '…'}
          </span>
        }
        actions={
          <>
            {backlog.data && (
              <Badge variant="neutral">{backlog.data.connected ? 'Connected' : 'Not connected'}</Badge>
            )}
            {backlog.data?.sample && (
              <Tip
                content={`Sample data: these issues are made up by the server. Nothing is read from ${providerMeta?.name ?? provider}.`}
              >
                <Badge variant="info" tabIndex={0} className="cursor-help">
                  <InfoCircledIcon aria-hidden className="size-3.5" />
                  Sample data
                </Badge>
              </Tip>
            )}
            <Button
              size="sm"
              variant="tertiary"
              onClick={() => void backlog.refetch()}
              loading={backlog.isFetching && !backlog.isPending}
            >
              <ReloadIcon aria-hidden />
              Refresh
            </Button>
          </>
        }
      >
        {backlog.isPending ? (
          <div role="status" aria-label="Loading the backlog" className="flex flex-col gap-2 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : backlog.isError ? (
          <div className="flex flex-col items-start gap-3 p-4">
            <p className="font-mono text-sm text-critical-ink">{errorMessage(backlog.error)}</p>
            <Button variant="secondary" size="sm" onClick={() => void backlog.refetch()}>
              Try again
            </Button>
          </div>
        ) : noBacklog(backlog.data) ? (
          <div className="p-4">
            <EmptyState
              title={NOT_CONNECTED.title}
              description={NOT_CONNECTED.description(providerMeta?.name ?? provider)}
            />
          </div>
        ) : visible.length === 0 ? (
          <div className="p-4">
            <EmptyState
              title={items.length === 0 ? 'The board has no issues' : 'No issues match'}
              description={items.length === 0 ? undefined : `Nothing on the board matches “${query.trim()}”.`}
            />
          </div>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th className="w-10">
                  <Checkbox
                    aria-label="Select all"
                    checked={allState}
                    onCheckedChange={toggleAll}
                  />
                </Th>
                <Th>Source Key</Th>
                <Th>Title</Th>
                <Th>Type</Th>
                <Th>Coding Agent</Th>
                <Th>Workflow</Th>
              </tr>
            </THead>
            <TBody>
              {visible.map((i) => {
                const on = selected.has(i.source_key)
                return (
                  <Tr
                    key={i.source_key}
                    interactive
                    aria-selected={on}
                    className={on ? 'bg-paper' : undefined}
                    onClick={() => toggle(i.source_key)}
                  >
                    <Td onClick={(e) => e.stopPropagation()}>
                      <Checkbox
                        aria-label={`Select ${i.source_key}`}
                        checked={on}
                        onCheckedChange={() => toggle(i.source_key)}
                      />
                    </Td>
                    <Td className="font-mono text-xs font-semibold whitespace-nowrap">{i.source_key}</Td>
                    <Td className="min-w-64">{i.title}</Td>
                    <Td>
                      <Badge variant={i.type === 'bug' ? 'outline' : 'neutral'}>{TYPE_META[i.type].label}</Badge>
                    </Td>
                    <Td className="font-mono text-xs">{i.engine}</Td>
                    <Td className="text-xs whitespace-nowrap">
                      {workflowName(i.workflow)}
                      <span className="ml-1.5 font-mono text-muted">{TYPE_META[i.type].prefix}</span>
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        )}
      </Panel>

      <div className="flex flex-wrap items-end justify-end gap-4 border-t border-line pt-2">
        <Field label="Start mode" className="w-full sm:w-80" id={`import-start-${uid}`}>
          <Select value={startMode} onValueChange={(v) => setStartMode(v as StartMode)}>
            <SelectTrigger />
            <SelectContent>
              {START_MODES.map((m) => (
                <SelectItem key={m.value} value={m.value}>
                  {m.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Tip content={importBlocked ?? (count === 0 ? 'Select the issues to import' : undefined)}>
          <Button
            variant="primary"
            disabled={count === 0 || !!importBlocked}
            loading={importItems.isPending}
            onClick={() => void runImport()}
          >
            Import Selected ({count}) to Queue
          </Button>
        </Tip>
      </div>
    </div>
  )
}
