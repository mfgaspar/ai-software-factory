# CLI reference

Every command that reports something takes `--json` and prints a stable JSON shape (the
same as the [HTTP API](api.md)). `--repo` defaults to the registered repo containing the
current directory. `compose <command> --help` shows the same options.

## Setup

| command | what it does |
|---|---|
| `compose init [--engine claude\|copilot] [--path .]` | install skills and templates (`.claude/skills/` for Claude Code, `.github/skills/` for Copilot), add a starter constitution and `.gitignore` entries, register the repo. Safe to run again; commits nothing |
| `compose check [--engine claude\|copilot]` | check git, the engine (installed; for Claude Code also signed in) and the current repo; exits 1 if something required is missing, with how to fix it |

## Repos

| command | what it does |
|---|---|
| `compose repo add <path\|url> [--name n]` | register a local clone, or clone a git URL into `~/.compose/repos/` |
| `compose repo list` | registered repos |
| `compose repo remove <repo> [--force] [--delete-clone]` | unregister (`--force` if it has runs; `--delete-clone` only for repos compose cloned) |

## Features

Used by the skills; also handy by hand. Outside a workflow run, a feature is a numbered
branch plus `specs/NNN-name/` in your current checkout.

| command | what it does |
|---|---|
| `compose feature new <description> [--name short] [--no-switch]` | create the next numbered branch and specs folder (inside a run: returns the run's feature) |
| `compose feature paths` | paths of the current feature (from `COMPOSE_FEATURE` or the branch), plus a `consolidation` entry listing each `.consolidation/` document's status (`null` without one) |
| `compose feature list` | features found in branches and specs folders |
| `compose feature show <feature>` | a feature's paths and which spec files exist |

## Workflows

| command | what it does |
|---|---|
| `compose workflow list` | built-in workflows, yours in `$COMPOSE_HOME/workflows/`, and the repo's in `.compose/workflows/` (repo shadows user, user shadows built-in) |
| `compose workflow info <id\|path>` | inputs, steps and the hooks that will run, tracking included |
| `compose workflow validate <path>` | check a workflow without running it |
| `compose workflow add <folder\|file\|url> [--force] [--user]` | install into `.compose/workflows/<id>/`, or `$COMPOSE_HOME/workflows/<id>/` with `--user` (works outside a repo) |
| `compose workflow remove <id> [--user]` | remove an installed workflow |

## Runs

```bash
compose run [workflow|path] [-i name=value ...] [--feature NNN-name] [--repo r]
            [--detach] [--interactive/--no-interactive] [-v]
compose status [<run>] [--status s] [--feature f] [--repo r] [-n 20]
compose resume <run> [--choice option] [-i name=value ...] [--detach] [-v]
compose abort <run>
```

- `-i name=value` sets an input; repeat it. `-i name=@file` reads the value from a file.
- Without `--feature`, a run creates a new feature (named from `feature_name` or the first
  required text input) with its own branch and worktree.
- When a feature run stops (completed, paused, failed or aborted) compose commits the
  worktree on the feature branch (`<feature>: <workflow name>`, with the state when it
  didn't complete; files ignored by git and the engines' own files stay out).
- When a feature run **completes**, compose also fast-forwards the default branch to the
  feature branch, so the work shows in the repo's own folder. It only fast-forwards: when
  the default branch changed since the feature started, or your checkout has files the
  merge would overwrite, nothing is merged, and compose prints the reason with the branch,
  the worktree folder and the `git diff` and `git merge` commands to run yourself. Turn it
  off with `features: {merge: false}` in the config. compose never pushes. A commit or
  merge that fails leaves the run's outcome as it was.
- In the foreground a run prints one line per step when the step ends, with its files,
  time and cost (`✓ Draft the documents   7 files · 1m12s · $0.03`), and a closing line
  with the run's totals. A step shows its `name` (its id when it has none); steps that only
  arrange others (`if`, `do-while`…) and `quiet` steps are left out unless they fail. On a
  terminal a live line shows the running step, its time, the files written so far, its
  cost and the model's latest commentary. Claude reports the cost only when a step ends,
  so until then the line shows an estimate from the tokens at the model's list price
  (`~$0.12`). `-v` shows every step, a
  `✎ <path>` line per file written, the commentary as `» …` lines and every other tool
  call with a hint (`· Read docs/a.md`).
  On a terminal it asks for missing inputs and gate decisions; `--no-interactive` pauses at
  gates.
- The foreground output names the coding engine and model when a step first uses them, and
  again whenever they change (`⚙ Engine: copilot (gpt-5)`). `--json` and `--detach` print
  nothing; the `engine_started` event carries `engine` and `model`.
- **Notifications**: compose sends a desktop notification when a run waits for answers or a
  gate decision, completes or fails, in the foreground, detached or through the API. On macOS,
  notifications are sent by the Compose Build desktop app; install and launch it once, then allow Compose Build
  under System Settings > Notifications. Linux uses `notify-send`, and Windows a PowerShell
  toast. `compose init` prints the system settings guidance the first time. Turn it off
  with `notifications: {enabled: false}` in the config, or `COMPOSE_NOTIFY=0`.
- `--detach` runs in a background process and returns the run id at once. Its output goes
  to `~/.compose/runs/<run>/process.log`.
- `resume` continues a paused or failed run. Completed steps are not run again; the failed
  or paused step starts over. `--choice` answers the gate it waits at.
- `abort` stops a running run at its next engine event, or ends a paused or failed one.
  An aborted run cannot be resumed.
- Exit codes of `run` and `resume`: 0 completed (or detached), 1 failed or aborted,
  3 paused at a gate.
- A run whose process died is marked failed the next time compose looks, and can be
  resumed. Only one run at a time per feature.
- Feature runs go through the consolidation pre-run check first: a repo that started consolidation
  needs a current PASS on its default branch (see [Fidelity Consolidation and build](consolidation.md#compose-build)).
  Repo-scoped workflows (`brainstorming`, `brainstorming-check`, `consolidation`, `consolidation-validate`)
  run on the consolidation branch instead and take no `--feature`.
- A brainstorming session paused for the person's next message shows it in `compose status <run>`:
  `Waiting for your message (turn 3): compose brainstorming say "…"`.

## Fidelity Consolidation and build

The three phases of the factory: optionally talk the idea through with `compose brainstorming`,
settle the foundation with `compose consolidation`, then build features on it with
`compose build`. See [Fidelity Consolidation and build](consolidation.md).

```bash
compose brainstorming [SOURCES...] [--mode chat|interactive] [--repo r] [-d] [-v]
compose brainstorming say MESSAGE [--repo r] [-v]
compose brainstorming handoff start|keep-talking [--repo r] [-v] [--json]
compose brainstorming status [--repo r]
compose consolidation [SOURCES...] [--mode mixed|auto|interactive] [--repo r] [-d]
                [--interactive/--no-interactive] [-v]
compose consolidation status [--repo r]
compose consolidation questions [--repo r]
compose consolidation answer ID ANSWER [--by NAME] [--no-resume] [--repo r] [-d] [-v]
compose consolidation check [--dir PATH]
compose consolidation validate [--repo r] [-d] [-v]
compose consolidation merge [--repo r]
compose build DESCRIPTION [--workflow id] [-i name=value ...] [--feature NNN-name] [--repo r]
              [-d] [--auto-approve/-y] [--interactive/--no-interactive] [-v]
```

| command | what it does |
|---|---|
| `compose brainstorming [SOURCES…]` | talk the design through before consolidation: a tracked run of the built-in `brainstorming` workflow, on the `consolidation` branch, that writes `.consolidation/design-summary.md` (or, when an approved summary is recorded, revises it in `.consolidation/design-summary.next.md`). Continues the repo's paused or failed brainstorming instead of starting another (a failed one reruns its failed turn); refused while a consolidation run holds the [foundation lock](consolidation.md#the-foundation-lock). `chat` (default) runs one engine turn per message: it prints each reply (`agent>`) and reads your next message at `you>`; empty input or Ctrl-D leaves the run paused, `/abort` aborts it. When the brainstorming judges the understanding is enough and the reviewer has checked the design summary, the chat shows the handoff card (the reviewed summary and what the reviewer fixed) and asks `Start Fidelity Consolidation? [s]tart / [k]eep talking (empty: later)`: `s` records your approval and completes the run (then run `compose consolidation`), `k` goes on talking, empty input leaves the run paused on the card with the `handoff` hint below. It needs a terminal unless `-d`, which returns once the reply is in (answer with `say`, or `handoff` when it stopped at the card). `interactive` attaches Claude Code (or Copilot) with `/consolidation-brainstorming`, with no per-turn tracking, then runs `brainstorming-check` as a tracked run, which checks the summary, records the approval and commits it (the skill never approves; compose does); a summary with problems or not approved stays a draft (exit 1). Sources are passed to the skill as given; a source named like a subcommand needs `./`. `--json` on a run left waiting gives `{run_id, turn, reply, status}` |
| `compose brainstorming say MESSAGE` | send your next message (credited to your git user name) to the brainstorming waiting for one, run that turn and print the reply. A failed brainstorming reruns its failed turn first, and your message is the turn after it. Exits 1 with `No brainstorming session is waiting for a message in <repo>` when there is none |
| `compose brainstorming handoff start\|keep-talking` | decide the handoff card of a brainstorming session that is waiting for it, once the reviewer has passed the design summary (the same decision as **Start Fidelity Consolidation** / **Keep talking** in the app, credited to your git user name). `start` records the approval (`approved_by`, `approved_at`, `revision`), lets the run check, commit and complete, and prints `Design summary approved. Fidelity Consolidation is next: compose consolidation`; `keep-talking` leaves the run paused for your next message (`say`). Exits 1 with `No brainstorming session is waiting for the handoff decision in <repo>` when there is none; a message sent with `say` to a brainstorming session waiting for the handoff is refused and points here. `--json` gives the run report |
| `compose brainstorming status` | the design summary (none, draft, or approved revision N with who approved it), whether a revision is in progress, the brainstorming in progress and its turn, and whether consolidation accounts for the approved revision (`accounted`). No model call |
| `compose consolidation [SOURCES…]` | start a consolidation run on the `consolidation` branch, from the given paths or URLs. `--mode` is `mixed` (default: draft, then ask and apply up to 4 rounds), `auto` (draft only, never asks) or `interactive` (Claude Code, or Copilot when it is the default engine, attached to this terminal, then a tracked validate). On a terminal a mixed run asks its questions there; with `-d` or `--no-interactive` it pauses for answers. A recorded design summary is passed to `/consolidation` first; a draft one is left out, with a warning. Refused while another foundation run (a consolidation run, or a brainstorming running, paused or failed) is active. A source named like a subcommand needs `./` (`compose consolidation ./status`); `compose consolidation start --help` lists the options |
| `compose consolidation status` | each document's status, the verdict and whether it's current, the pending questions, whether the constitution is current, the areas by rating (`Areas: 31 settled, 18 inferred, 4 need a person, 2 not applicable`, once a run has written the coverage record), the active consolidation run, the brainstorming line (`Brainstorming: none`, `in progress (run …, turn n)`, `draft, not approved (finish it with compose brainstorming)`, or `approved revision N, accounted for` / `not yet accounted for by consolidation`; `brainstorming` in the JSON, as `compose brainstorming status --json`), and whether `compose build` would start. No model call |
| `compose consolidation questions` | the pending questions in the order they're asked: id, kind, document, question, options (with the approver) and recommendation |
| `compose consolidation answer ID ANSWER` | record an answer in the questions file. `--by` defaults to the git user name (an approval needs its approver). Resumes the paused consolidation run once nothing it asked is pending, unless `--no-resume`; `-d` resumes it in the background |
| `compose consolidation check` | check `.consolidation/coverage.yml` and the pending questions against the manifest's areas (see [Areas and the coverage record](consolidation.md#areas-and-the-coverage-record)). Reads the `.consolidation/` folder of the current directory, or of `--dir`, as it is on disk: no registered repo is needed, so the consolidation skills can run it wherever they work. Prints each problem and the areas by rating; `--json` gives `ok`, `problems` and `counts`. With a recorded design summary, its items' design problems are among them (`design: G-1: no entry in coverage.yml design`; see [the `design:` section](consolidation.md#the-design-coverage-section-and-the-verdict)). Exits 1 when there are problems, 2 when there is no `.consolidation/` folder. No model call |
| `compose consolidation validate` | run `/consolidation-validate` as a tracked run: records the verdict; on PASS publishes the foundation to `.compose/memory/`, commits and merges. Exits 1 on FAIL |
| `compose consolidation merge` | retry merging a passing `consolidation` branch into the default branch. Exits 1 while the merge is pending, with the reason |
| `compose build DESCRIPTION` | run the default workflow (or `--workflow`) on a new feature (or `--feature`) with DESCRIPTION as its spec, after the pre-run check. A refusal exits 1 with each problem and its fix; warnings go to stderr and under `warnings` in the JSON. `-i` sets other inputs, as in `compose run`. `--auto-approve` (`-y`) takes `approve` (or `install`, as at the skills gate) at every gate that has a `reject` option, printing `✓ auto-approved: <gate message> → <choice>` for each, and says yes to hook confirmations, so the run doesn't wait for a person there (consolidation questions still wait for their approver) |

Every one takes `--json`. Exit codes of runs started here are those of `compose run` (0
completed or detached, 1 failed or aborted, 3 paused), except that a brainstorming session left waiting
for your next message exits 0: waiting is the normal end of a turn.

`compose clarity …` and `compose brainstorm …`, the names before Fidelity Consolidation and
Brainstorming were renamed, still work as hidden, deprecated aliases: they print
`compose clarity is deprecated; use compose consolidation.` (or the brainstorming one) to
stderr and run the same command. The `clarity:` section of `config.yml` is still read as
`consolidation:` (see [Renamed from Clarity](consolidation.md#renamed-from-clarity)).

## Reports

```bash
compose trace <run> [--step id] [--full]
compose changes <run> [--step id]
compose cost [--run r | --feature f | --repo r | --all] [--by step|run|feature|repo|day|user]
             [--since 2026-11-01] [--until 2026-12-01]
```

`--by user` groups by who started the run: the git user name, else the OS user, recorded
when the run is created. A run started before that was recorded shows as `unknown`.

- `trace`: each step's messages, tool calls and results (from
  `steps/<exec id>.actions.jsonl`), with each hook's own actions under
  it, cut to one line each, and the path of each engine step's transcript. `--full` reads the
  transcripts instead: the prompt compose sent, the session (id, model, permission mode,
  Claude Code version), the model's thinking and messages, every tool call with its whole
  input and result (subagents marked `↳`), permission refusals and the final result. With
  `--json`, `--full` adds each transcript's entries under `transcript_entries`. The built-in
  tracking hooks show only in `--json`.
- **Transcripts**: every engine execution (step or hook) keeps its whole session in
  `~/.compose/runs/<run>/steps/<exec id>.transcript.jsonl`. The first line (`compose_task`)
  is what compose asked: prompt, folder, permission mode, allowed tools and, for the `cli`
  transport, the command line. Every line after it is Claude Code's `stream-json` output,
  exactly as printed (the `sdk` transport writes its messages in the same shape), and a
  last `compose_stderr` line holds what Claude Code wrote to stderr. Lines are written as
  they arrive, so an aborted or killed step keeps what it did. compose never deletes them.
- `changes`: files and lines per step, counting everything in the step's window (its hooks
  too); `--json` also breaks out what each hook changed. Read from
  `~/.compose/runs/<run>/steps/<exec id>.changes.jsonl`.
- `cost`: cost, tokens (input, output, cache read, cache write), files and lines, grouped.
  Defaults to the current repo and `--by run` (or `--by step` with `--run`). Files and lines
  are summed from each step's own totals, so a file changed by two steps counts in both.
  Called workflows count toward the run that called
  them.

## Server

```bash
compose serve [--host 127.0.0.1] [--port 8765] [--log-level info] [--sample-data]
```

`--sample-data` serves made-up backlogs and placeholder quality scores (see
[api.md](api.md#dashboard-sample-backlog-and-placeholder-scores)); also `server.sample_data:
true` or `COMPOSE_SAMPLE_DATA=1`. Off by default.

See [api.md](api.md). Set `server.token` in `~/.compose/config.yml` (or
`COMPOSE_API_TOKEN`) before binding to anything but localhost.

## Configuration

`~/.compose/config.yml` (or `$COMPOSE_HOME/config.yml`), all optional:

```yaml
defaults:
  engine: claude             # or copilot: every step without its own or its workflow's `engine`;
                             # init and check use it when --engine is not given
  model: claude-sonnet-5-5   # used when a workflow or step names none
  workflow: automated        # what compose run and compose build start when none is named
consolidation:
  branch: consolidation            # the branch (and worktree) consolidation runs work on
features:
  merge: true                # a completed feature run fast-forwards the default branch to it
notifications:
  enabled: true              # desktop notifications (COMPOSE_NOTIFY=0 also turns them off)
telemetry:
  enabled: false             # export runs as OpenTelemetry traces and metrics (see below)
  service_name: compose
server:
  name: compose              # what GET /server calls this server
  host: 127.0.0.1
  port: 8765
  token: null
  cors_origins: []           # browser origins allowed to call the API
  capacity: null             # starting capacity (1-50, null: 3); PUT /server/settings wins
  sample_data: false         # sample backlogs and scores (--sample-data, COMPOSE_SAMPLE_DATA)
auth:                        # sign-in through Dex; see api.md (no issuer: as without it)
  issuer: null
  client_ids: []
  public_client_id: compose-desktop
  admin_groups: []
  groups_claim: groups
engines:                     # default engine_options per engine
  claude:
    transport: cli           # cli (claude -p, stream-json) or sdk (Claude Agent SDK)
  copilot:
    permission_mode: allow-all  # allow-all (default), assisted or rules
```

Inside a run, steps and hooks see `COMPOSE_RUN_ID`, `COMPOSE_REPO`, `COMPOSE_SCOPE`
(`feature`, or `repo` for consolidation runs), `COMPOSE_FEATURE` (feature runs only) and
`COMPOSE_WORKFLOW_DIR`.

### OpenTelemetry

Set `telemetry: {enabled: true}` and install the extra (`pip install 'compose-sdd[otel]'`) to
export runs over OTLP/HTTP. Where they go is set by the standard environment variables
(`OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`…). With the SDK missing,
compose logs a warning and exports nothing.

- **Traces**: one trace per root run (child `workflow` steps nest under their parent). Spans
  are `run <workflow>` and `<type> <step id>`, written when they end with their recorded start
  and end, so a run that paused at a gate and resumed later (even in another process) is one
  trace, and a step that waited at a gate is one span covering the wait. Attributes:
  `compose.run_id`, `compose.workflow`, `compose.step_id`, `compose.step_type`,
  `compose.status`, `compose.cost_usd`, `gen_ai.system` (the engine), `gen_ai.request.model`,
  `gen_ai.usage.*_tokens` and `enduser.id` (who started the run). Failed and aborted steps
  and runs have error status. Hooks are not exported yet.
- **Metrics**: counters `compose.cost` (USD), `compose.tokens` (by `gen_ai.token.type`),
  `compose.steps` and `compose.runs`, by workflow, repo, engine, model and user.
- Prompts, tool calls and file contents are never exported.
