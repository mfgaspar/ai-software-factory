# Brainstorm: a first phase before clarity

Date: 2026-11-26. Status: approved 2026-11-26.

## Intent

compose has two phases today: **clarity** (the foundation: why, rules and how) and **build**
(features, one at a time). Clarity starts from documents. When a team has an idea but no
documents yet, nothing helps them work out what they want before clarity starts drafting.

This adds a first phase, **brainstorm**: a conversation, one question at a time, that turns a
rough idea into an approved **design summary**. Clarity then reads that summary as its first
source, and compose checks that everything the summary settled made it into the foundation.

```
Brainstorm (optional)  →  Clarity  →  Build
.clarity/design-summary.md   .clarity/…     features
```

### Where this sits

This is the first of three projects, agreed in order:

1. **This one:** brainstorm → clarity → build in compose itself (core, CLI, HTTP API).
2. **The shared server:** one compose server per team (10–20 people), sign-in through Dex
   (SSO, federating to other identity providers), every action recorded under the signed-in
   person, work items (a queue of features and bugs with Pending / Started / Stopped / Needs
   Attention / Completed / Buggy), Pause and Retry.
3. **The desktop and web app** (Electron + React, following `design/`), a client of one or
   more servers.

Projects 2 and 3 are out of scope here. This project's API must be what project 3's
brainstorm chat will call, so it is designed for a client that sends one message at a time
and streams the replies.

## Goals

- `compose brainstorm` holds a conversation with the engine, using an adapted copy of the
  superpowers `brainstorming` skill, and ends with an approved `.clarity/design-summary.md`.
- The same conversation can be held from the CLI and over the HTTP API, and is tracked like
  any run: every turn has its cost, tokens, trace and live event stream, and every message
  from a person is recorded with who sent it.
- A conversation that stops halfway (the person walks away, the server restarts) is picked up
  where it left off.
- Clarity reads the approved design summary as its first source, without being told to.
- **Nothing in the summary is lost silently.** Every goal, non-goal, anti-goal, constraint and
  decision in the summary has a stable ID, and clarity's coverage record must account for
  each one. `compose clarity check`, and therefore a PASS verdict, fails while one isn't.
- Teams can always go back: brainstorm again on a project that already passed clarity. The
  new conversation starts from the existing summary and updates it in place; the change
  re-opens clarity.

## Non-goals

- Brainstorming per feature or bug (the "Spec Brainstorming Agent" on screen 3b). That is
  feature-level and belongs to project 3 / build.
- The app, the shared server, Dex, work items, user instructions.
- New engines (Gemini, OpenCode).
- Making brainstorm required. A project with good documents goes straight to clarity, as
  today.

## Anti-goals (would make this a failure even if it works)

- The brainstorm writes code, scaffolds, or edits any clarity document other than the design
  summary.
- A conversation is lost when the server restarts or the person comes back the next day.
- Whether the summary was captured is decided by asking a model to compare documents (it
  would answer differently each run). The check must be deterministic.
- The conversation turns into batched questions. One question at a time is the point.

## Constraints

- **Built on the existing run machinery.** A brainstorm is a run of a built-in workflow, in
  the store, visible in `compose status`, `trace`, `cost` and the API, like clarity.
- **Engines.** Claude Code through the Claude Agent SDK on both transports
  (`ClaudeAgentOptions`), and GitHub Copilot. Continuing a session is
  `ClaudeAgentOptions(resume=<session_id>)` (`claude -p --resume` on the CLI transport).
  Copilot's equivalent must be confirmed (see **Left to the builder**).
- **Skill provenance.** obra/superpowers `skills/brainstorming`, MIT. Vendored and adapted
  like the clarity skills (adapted from microsoft/clarity-agent), with attribution.
- **One writer on the clarity branch.** Brainstorm and clarity both write the `clarity`
  branch and worktree.
- The existing behaviours documented in `docs/clarity.md` (fingerprint, verdict, pre-run
  check, memory publishing) keep working unchanged for repos that never brainstorm.

## Approaches

Considered for how the conversation runs, especially over the API:

| | How | Trade-off |
|---|---|---|
| A. Terminal only | `compose brainstorm` launches Claude Code attached to the terminal with the skill (like `clarity --mode interactive`), then checks the summary | Cheapest. compose sees only the result: no per-turn tracking, nothing for the API or the app |
| **B. One step per turn, resuming the engine session** (chosen) | A brainstorm is a run. Each person message runs one engine turn that resumes the same session; between turns the run is paused, waiting for a message | Every turn tracked and streamed; CLI and app use one mechanism; stopping and coming back is resuming the run. New work: session resume in the engines, a new step type |
| C. Batched questions | Draft a summary from sources, ask what's open through `questions.yml`, like clarity `mixed` | Works over the API almost for free, but loses the one-question conversation that is the point, and overlaps clarity |

**Picked: B**, by the user, 2026-11-26. A stays available as `--mode interactive` for people
who want full Claude Code (my call). Within B, each turn is a separate resumed call rather
than one long-lived `ClaudeSDKClient`: a turn may wait hours for a reply, and an open session
would not survive a server restart (my call).

## The design

### 1. The skill: `clarity-brainstorm`

`src/compose/assets/skills/clarity-brainstorm/`, adapted from superpowers `brainstorming`
(MIT, credited in the skill and the README). Named in the clarity family, distinct from the
existing `clarity-failure-brainstorm` (failure modes).

Kept from the original: look before you ask (read the repo and any sources first); one
question per message; open questions first; play back each understood part and ask what is
wrong; lay out 2–3 approaches in a message of their own and have the person pick; the hard
gate (nothing is built).

Changed:

- **Output** is `.clarity/design-summary.md` in the clarity worktree, not
  `docs/superpowers/specs/…`. It never invokes `writing-plans` or any implementation skill;
  it ends by telling the person clarity is next (`compose clarity`).
- **Stable IDs** on every item (format below).
- **Approval in the conversation.** When the person approves the summary, the skill sets
  `status: approved` in its front matter. That is how compose knows the brainstorm is done
  (see §3). It never sets it without the person's explicit approval in the latest message.
- **Revising.** If `.clarity/design-summary.md` exists, the skill starts from it: plays back
  what it holds and asks what is changing. It writes the revision to
  `.clarity/design-summary.next.md` (a copy it edits), never to the approved file. IDs are
  never renumbered or reused; a dropped item stays with `(withdrawn: <reason>)`. New items
  take the next free number. See §2 for how the revision replaces the approved file.
- **Dropped** (my call): the visual companion (a browser tab served from the engine's machine
  makes no sense on a server) and spikes (the hard gate is absolute here; the brainstorm runs
  in the clarity worktree, which must not get code). The builder check is kept: before asking
  for approval, the skill has a fresh subagent read the summary as a clarity author and
  report what it would have to guess (on engines without subagents, it reads it that way
  itself).
- **Scope reminder** in the skill: it settles the application's why, goals, constraints and
  shape. It does not write the clarity documents and does not list features (clarity never
  holds the what of a feature, `docs/clarity.md`).

### 2. The design summary: `.clarity/design-summary.md`

```markdown
---
status: draft            # draft | approved
revision: 1
approved_by: null        # who approved, as compose recorded it
approved_at: null
---
# <Project>: design summary

## Intent
<prose: what this is and why>

## Goals
- **G-1** …
## Non-goals
- **N-1** …
## Anti-goals
- **A-1** …
## Constraints
- **C-1** …
## Approaches
<the 2–3 considered, trade-offs> 
- **D-1** Chose … because …      (decisions)
## Open for clarity
- **O-1** … (what the brainstorm deliberately left for clarity to settle)
```

- IDs: `G-`, `N-`, `A-`, `C-`, `D-`, `O-` plus a number, bold at the start of a list item.
  compose parses them; a duplicate or malformed ID fails the check.
- compose writes `approved_by`, `approved_at` and `revision` itself (the skill only sets
  `status`), so the record of who approved comes from compose, not the model.
- **Two files, so an approved design is never lost** (my call, from the builder check):
  - `design-summary.md` only ever holds an **approved** revision (or, on a first brainstorm
    that hasn't finished, a `draft` revision 1).
  - A revising brainstorm works in `design-summary.next.md`. On approval compose moves it over
    `design-summary.md`, sets `revision` to the previous one plus one, and fills the approval
    fields. An abandoned revision leaves the approved file untouched; the next brainstorm
    continues from `.next.md`.
  - `design-summary.next.md` is excluded from the fingerprint (added to the exclusion list
    next to `questions.yml`), so an unfinished revision doesn't invalidate a PASS.
  - Approval is detected on the file being worked on: `design-summary.md` for a first
    brainstorm, `.next.md` for a revision. compose resets that file's `status` to `draft` at
    setup if it isn't already, so a revising run can't complete on turn 1.
- It is part of the clarity fingerprint (it lives in `.clarity/` and is not in the exclusion
  list). Editing it after a PASS makes the verdict not current. This is intended: a changed
  design must be checked again.
- Not published to `.compose/memory/` (my call): feature work reads the clarity documents,
  which carry the substance.

### 3. The run: a `brainstorm` workflow and a `conversation` step

New built-in workflow `brainstorm`, inputs `sources` (optional, as clarity) and `reasoning`
(model):

1. **setup** (`type: clarity`, new action `open-branch`): create or reuse the `clarity` branch
   and worktree, as a clarity run does.
2. **talk** (`type: conversation`, new step type): the loop below.
3. **check** (`type: clarity`, new action `check-design-summary`): front matter valid,
   `status: approved`, IDs well-formed and unique, no ID from the approved revision missing
   (withdrawn is fine, deleted is not). A failure runs one more engine turn with the problems
   as its message, without waiting for a person (at most 3 times, then the run fails with
   them); `talk` and `check` sit in a `do-while`. The fix turn is told to correct the format
   only. It keeps the person's approval: `approved_by`/`approved_at` stay those of the
   person's approving message, and the fix turn's diff is in its trace (my call).
4. **commit** (`type: clarity`, existing `commit`): commit `.clarity/design-summary.md` on the
   clarity branch.

The `conversation` step:

- Each **turn** is one engine call, tracked as a step execution (`talk#<n>`) with its own
  cost, tokens, transcript and trace. Turn 1 sends the skill invocation
  (`/clarity-brainstorm <sources>`); later turns send the person's message and resume the
  session recorded by the previous turn.
- After a turn, compose reads the summary's front matter. `status: approved` → the step
  completes (compose fills `approved_by`/`approved_at` from the message that preceded the
  turn). Otherwise the run **pauses** with
  `waiting: {step_id: "talk", kind: "message", turn: n, reply: "<the engine's last message>"}`.
- A person's message resumes the run with `{message, by}`. compose writes it to the event log
  (`type: person_message`, with `by` and the turn) before running the turn, so the full
  conversation is in the log, both sides, with who spoke.
- **Ending without approval:** `compose abort <run>`. The draft summary stays on the clarity
  branch (committed by the abort path, as clarity does today) and the next brainstorm picks it
  up.
- **Server restart mid-turn:** the run is marked failed, as today; resuming it reruns that
  turn from the last recorded session ID with the same message. A **failed** brainstorm
  still holds the foundation lock (§4) until it is resumed or aborted. `compose brainstorm`,
  `POST /repos/{repo}/brainstorm` and `POST /repos/{repo}/brainstorm/messages` resume it
  automatically (a message sent then becomes the next turn after the rerun one); clarity
  refuses while it is held, naming `compose brainstorm` or `compose abort <run>` as the fix
  (my call).
- Per-turn and whole-run budgets use the existing limits (`max_cost_usd`, `max_turns` per
  engine call).

Engines: `EngineOptions` gains `resume_session: str | None`. Claude maps it to
`ClaudeAgentOptions(resume=…)` on both transports. Copilot maps it to its resume flag. An
engine that can't resume refuses the workflow at start with a clear error. The fake engine
supports it for tests.

### 4. One writer at a time

There is one active **foundation run** per repo: a brainstorm (running, paused or failed) or
a clarity run (running or paused, as today). Starting one while the other is active is refused (409 / exit 1), the same rule and
message style clarity uses today for a second clarity run.

### 5. Clarity reads the summary and accounts for every item

- **As a source.** When `.clarity/design-summary.md` exists with `status: approved`, clarity
  adds it as the first source, before any given. A `draft` summary (a first brainstorm that
  never finished) is ignored with a warning ("an unapproved design summary from an
  unfinished brainstorm is not used; finish it with `compose brainstorm` or remove it").
  `design-summary.next.md` is never read by clarity.
- **How clarity's rules treat it** (my calls; the clarity skills and manifest rules are
  updated to say so):
  - **It counts as stated by a person.** A person approved it, so an item in it satisfies
    the manifest's "stated" tests for the area it informs: clarity records the area as
    settled with `basis: "design-summary.md G-3"` and does not ask again. It still asks
    where the summary is vague for that area, as for any source.
  - **Against the code:** existing rules hold. The summary is intent; where it describes
    something the code doesn't do yet, that is direction, not a conflict. Where it
    contradicts something the code already does, that is a conflict, raised like any other.
  - **Decisions (`D-`)** are closed choices, not open forks, so they don't get an ADR by the
    decision rule. Each is recorded as a rule in the document that owns it. When it is an
    architecture-level choice (stack, structure, an integration), it is written as an ADR
    with status `accepted` that cites the summary item, so the record of the decision isn't
    lost.
  - **Open items (`O-`)** are raised as questions on the area they belong to.
- **In the coverage record.** `.clarity/coverage.yml` gains a `design:` section, written by
  `/clarity` in `draft` and `apply`:

  ```yaml
  design:
    revision: 1                  # the summary revision this accounts for
    items:
      - id: G-1
        covered_by: ["goal/requirements.md#performance"]   # areas
      - id: D-2
        covered_by: ["decisions/adr-0003.md"]
      - id: O-1
        questions: ["Q-014"]     # raised, not yet settled
      - id: N-2
        not_applicable: "a non-goal; recorded in goal/problem.md#scope"  # reason required
  ```

- **`covered_by`** takes a document (`decisions/adr-0003.md`) or an area
  (`goal/requirements.md#performance`); either must exist in the manifest or on disk under
  `.clarity/`.
- **The check** (compose code, no model judgement) finds a **design problem** when: an ID in
  the approved summary (withdrawn excepted) has no entry; an entry points to a document,
  area or question that doesn't exist; `design.revision` isn't the summary's; an entry has
  none of `covered_by`, `questions`, `not_applicable`; or an entry has only `questions`.
- **What it blocks** (my call; this is what "making sure all info was captured" means):
  - **The verdict.** `record-verdict`, in both the `clarity` and `clarity-validate`
    workflows, records FAIL when there is any design problem, even if `/clarity-validate`
    said PASS. `incomplete` is the model's count plus the number of items with a design
    problem, and the verdict carries the list (`design_problems: [{id, problem}]`).
  - **Not the drafting steps.** `check-draft` and `check-apply` report design problems like
    the other coverage findings and keep going, so mixed mode still asks the questions that
    `O-` items need.
  - `compose clarity check` reports them with exit 1.
  - The existing coverage findings stay advisory. A repo with no approved summary sees no
    change at all.
- The clarity skills are updated to write the `design:` section in `draft` and `apply`.

### 6. Going back

- `compose brainstorm` on a repo with an existing approved summary starts the revising
  conversation (§1). On approval, compose replaces the summary and bumps `revision`; the
  fingerprint changes, the verdict is no longer current, and `coverage.yml`'s
  `design.revision` no longer matches, so the next clarity run must account for the new and
  changed items.
- If the default branch already has `.clarity/` (clarity passed and merged), the brainstorm
  reopens the `clarity` branch from it, as running `compose clarity` again does.
- `compose clarity` can be run again at any time, as today.
- The pre-run check for builds is unchanged; it already refuses on a verdict that isn't
  current or clarity in progress on the `clarity` branch.

### 7. CLI

```bash
compose brainstorm [SOURCES...] [--mode chat|interactive] [-d] [--json] [--repo]
compose brainstorm say "<message>" [--repo] [--json]      # answer a waiting brainstorm
compose brainstorm status [--repo] [--json]
```

- `chat` (default): prints each reply as it streams, then reads the next message at a prompt
  in the terminal; empty input or Ctrl-D leaves the run paused (resume later with
  `compose brainstorm` or `say`). `/abort` at the prompt aborts. Needs a terminal unless `-d`.
- `-d`: starts (or continues) and returns once the first reply is in; answer with `say`.
- `interactive`: approach A, Claude Code attached with `/clarity-brainstorm`; when it ends,
  compose runs `check-design-summary` and `commit` as a tracked run. Like clarity
  interactive, no per-turn tracking.
- `compose brainstorm` with a paused brainstorm continues it (prints the last reply, then
  the prompt) rather than starting another.
- `by` on the CLI is the git user name of the repo (`git config user.name`), falling back to
  the OS user (my call; project 2 replaces it with the signed-in identity on the server).
- `compose clarity status` gains a **brainstorm** line: none / in progress (run, turn) /
  approved revision N, and whether clarity has accounted for that revision.

### 8. HTTP API

| method and path | body | response |
|---|---|---|
| `POST /repos/{repo}/brainstorm` | `{sources?: [str], message?: str, by?: str}` | 202, run brief with `run_id`. 409 while a foundation run is active. `interactive` is not offered |
| `GET /repos/{repo}/brainstorm` | — | `{summary: {exists, status, revision, approved_by, approved_at, items: {G: n, …}}, active_run, accounted: bool}` |
| `GET /repos/{repo}/brainstorm/messages` | — | the conversation in order: `[{turn, from: "person"\|"agent", by?, text, at}]` |
| `POST /repos/{repo}/brainstorm/messages` | `{message, by}` | 202 `{run_id, turn}`. 409 if no brainstorm is waiting for a message |

Replies stream through the existing `GET /runs/{run}/events?stream=true`. `GET /runs/{run}`
shows `waiting.kind: "message"` and the last reply. `docs/openapi.json` is regenerated.

### 9. Docs

README and `docs/clarity.md` describe three phases; new **Brainstorm** section in
`docs/clarity.md`; `docs/cli.md`, `docs/api.md` updated; `/compose` skill (which operates
compose) learns the new commands.

## Left to the builder

- Confirm Copilot can resume a session non-interactively (and which flag). If it can't, the
  `chat` mode refuses on Copilot with a clear message; `interactive` still works.
- How streaming replies are printed in `chat` mode, reusing the existing progress output.
- The exact wording of the skill's adaptation, following the structure in §1.
- Whether `talk#<n>` executions nest under one `talk` execution or sit flat, following how
  `do-while` iterations are recorded today.
- What an optional `message` on `POST /repos/{repo}/brainstorm` means on turn 1 (sensible:
  appended to the skill invocation as the person's opening idea).
- Which run `GET /repos/{repo}/brainstorm/messages` shows (sensible: the active brainstorm,
  else the latest one).
- Test layout, following the repo's existing tests (fake engine with sessions; the check as
  unit tests; one end-to-end brainstorm → clarity check over the fake engine).
