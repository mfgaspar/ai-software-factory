---
name: compose
description: Operate compose for the user — start spec-driven workflows (automated — the default — full-cycle, quick, bugfix or custom), check run status, answer gates, resume or abort runs, and report traces, file changes and cost. Use when the user asks to run a compose workflow or asks about a compose run.
argument-hint: "[what to do, e.g. run full-cycle for <feature>]"
---

# Operate compose

The user's request:

```text
$ARGUMENTS
```

compose runs multi-step development workflows (specify → plan → tasks → implement → converge, …) on
Claude Code in a separate worktree per feature, and records every step's actions, cost and
file changes. You drive it through the `compose` CLI. Always pass `--json` when you need to
read results, and summarize them for the user in plain language instead of pasting JSON.

## The three phases

A project goes through up to three phases, in this order:

1. **Brainstorming** (optional): a conversation, one question at a time, that turns a rough idea
   into an approved design summary, `.consolidation/design-summary.md` on the consolidation branch.
2. **Fidelity Consolidation**: the foundation (why, rules and how) in `.consolidation/`, drafted from the
   approved summary first, then any other sources. It can't pass while an item of the
   summary is unaccounted for.
3. **Build**: features, one at a time (`compose build "<description>"`, or `compose run`
   below), within that foundation.

A project with good documents can skip the brainstorming and start at consolidation. Only one
brainstorming or consolidation run is active per repository; starting the other is refused until it
finishes or is aborted.

### Brainstorming

- `compose brainstorming [SOURCES...] [--mode chat|interactive] [-d]` starts a brainstorming session from
  any documents, folders or URLs given, or continues the paused or failed one. `chat` (the
  default) prints each reply and reads the next message in the terminal; `interactive`
  opens Claude Code attached to the terminal. With `-d` it returns once the first reply is
  in, which is what you want when you drive it: show the user the reply.
- `compose brainstorming say "<message>"` sends the user's next message and prints the reply.
  **The messages are the user's**: send only what they tell you to say, in their words, and
  never answer the brainstorming session's questions yourself. The brainstorming ends when the user
  approves the summary in a message; compose then checks it and records who approved it.
- `compose brainstorming status --json` shows the summary (draft or approved, its revision and
  items), the brainstorming in progress, and whether consolidation has accounted for it.
- Running `compose brainstorming` again after an approved summary revises it; the change
  re-opens consolidation. To stop a brainstorming session for good, `compose abort <run_id>` (confirm with
  the user first); its draft is kept.
- When the summary is approved, consolidation is next: `compose consolidation`. `compose consolidation status`
  shows the foundation, its questions and the brainstorming line.

Over the HTTP API (`compose serve`):

- `POST /repos/{repo}/brainstorming` with `{sources?, message?, by?}` starts or continues one
  (202 with the run id; 409 while another brainstorming session or consolidation run is active).
- `GET /repos/{repo}/brainstorming` gives the summary, the active run and whether consolidation
  accounts for it.
- `GET /repos/{repo}/brainstorming/messages` gives the conversation, in order, both sides.
- `POST /repos/{repo}/brainstorming/messages` with `{message, by}` sends the next message (202
  with the run id and turn; 409 when no brainstorming session is waiting for one). Replies stream on
  `GET /runs/{run}/events?stream=true`.

## Starting work

- See which workflows exist: `compose workflow list --json`; details and inputs:
  `compose workflow info <id>`.
- Start a run in the current repository:

  ```bash
  compose run <workflow> -i spec="<feature description>" --json
  ```

  Pass each input as `-i name=value` (`-i spec=@path/to/file.md` reads a file). Use
  `--feature NNN-name` to continue an existing feature, and `--detach` to run it in the
  background: it prints the run id at once and the run carries on after the command
  returns. Without `--detach` the command waits until the run completes, pauses or fails,
  which can take a long time — prefer `--detach` for anything beyond a quick test. Exit
  codes: 0 completed, 1 failed or aborted, 3 paused at a gate.
- Before the first run in a repository, `compose check` must pass; if it reports the repo
  is not initialized, run `compose init --engine claude`.

## Following a run

- `compose status --json` lists recent runs; `compose status <run_id> --json` shows every
  step with its status, cost and changes.
- A **paused** run is waiting at a gate (a human review). Tell the user what the gate asks
  and where the files to review are (in the feature's worktree, shown in the status). Only
  the user decides: never answer a gate yourself. When they decide, run
  `compose resume <run_id> --choice <option> --detach`.
- A **failed** run shows the failing step and its error. Explain it; after the cause is
  fixed (or with new inputs: `-i name=value`), `compose resume <run_id>` retries from the
  failed step. Completed steps are not repeated.
- `compose abort <run_id>` stops a run. Confirm with the user first.

## Reporting

- What the engine did: `compose trace <run_id> --json` (add `--step <id>` for one step).
- Files and lines changed: `compose changes <run_id> --json`.
- Cost: `compose cost --run <run_id> --json`, or `compose cost --by step|run|feature|day`
  for totals across runs.

Report cost as the engine reported it (on subscription plans it is a notional API-price
figure). Never invent numbers: if a command fails, show the error and what it suggests.
