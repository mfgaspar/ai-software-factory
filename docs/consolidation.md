# Fidelity Consolidation and build

compose is a software factory with three phases:

1. **`compose brainstorming`, the idea (optional).** A conversation, one question at a time,
   that turns a rough idea into an approved design summary, `.consolidation/design-summary.md`,
   whose every item consolidation then accounts for. See [Brainstorming](#brainstorming).
2. **`compose consolidation`, the foundation.** It settles the application's **why**, its **rules**
   and its **how** once: the problem, stakeholders, non-functional requirements, constraints
   and standards, open questions, solution, failure analysis, architecture, ADRs, product
   brief, UX standards, API conventions, domain model and data rules, setup guide and
   summaries, in `.consolidation/`. This is where people are involved: they answer questions,
   confirm the foundation and approve it.
3. **`compose build`, delivery.** It specifies and builds features autonomously, one at a
   time, inside that foundation.

```bash
compose brainstorming               # optional: talk the idea through into a design summary
compose consolidation docs/            # draft from the summary and your documents, then answer what's open
compose consolidation status           # documents, verdict, questions, whether a build can start
compose build "Wishlist for signed-in users"
```

Fidelity Consolidation never holds the **what** of a feature: functional requirements, feature lists,
screens, endpoints or feature tables. compose defines those one feature at a time
(`/compose-specify`, then `/compose-plan`), inside consolidation's rules. See
[How compose uses consolidation](#how-compose-uses-consolidation).

The work itself is done by the consolidation skills, Claude Code skills adapted from
[microsoft/clarity-agent](https://github.com/microsoft/clarity-agent) (MIT): plain Markdown
instructions plus data files, with no runtime. compose orchestrates them as tracked runs; it
doesn't reimplement them. They also work by hand in Claude Code (see
[The consolidation skills by hand](#the-consolidation-skills-by-hand)). compose installs them alongside its
own skills, with `compose init` and in every run's worktree.

## Renamed from Clarity

Fidelity Consolidation was called Clarity, and Brainstorming was Brainstorm. Everything that
carried the old names now carries the new ones: the `.consolidation/` folder, the
`consolidation` branch and its worktree (`~/.compose/worktrees/<repo>/consolidation/`), the
`consolidation`, `consolidation-validate`, `brainstorming` and `brainstorming-check`
workflows and the `type: consolidation` step, the `consolidation-*` skills (installed copies
under the old `clarity-*` names are removed when compose installs the new ones, unless the repo
tracks them), `compose consolidation` and `compose brainstorming`, the API paths and the
validator's `CONSOLIDATION: PASS` line. What was written before keeps working:

- **The repo.** When the server starts, when a repo-scoped run is created or starts executing
  (a resumed one too, from the server or a terminal, under that run's repo lock), and before
  an interactive `compose brainstorming` or `compose consolidation` session, compose renames the `clarity` branch to `consolidation` and `.clarity/` to
  `.consolidation/` (and `failures/brainstorm/` to `failures/brainstorming/`) in its worktree,
  in one commit of exactly what was committed (uncommitted edits stay uncommitted), which
  reaches the default branch with the next merge. It never does while a run is executing in
  the repo (it waits for the repo lock to be free), and leaves a branch alone that someone has
  checked out in a checkout of their own. A brainstorming session or consolidation run that is
  paused (or failed and can be continued) keeps working in its old worktree folder
  `~/.compose/worktrees/<repo>/clarity/`, since its engine session belongs to that folder; its
  next turn is told where the design summary is now (paths its saved state keeps under
  `.clarity/` are read in their new place once the folder is renamed), and the folder moves to `consolidation/`
  once the run has ended. A commit that can't be made (staged changes, a held `index.lock`)
  puts the folders back and is tried again later. Nothing is overwritten: a `.clarity/` next
  to an existing `.consolidation/` is left as it is. Until that merge, a default branch (or
  checkout) that still has `.clarity/` is read as it is, by the pre-run check too. The
  fingerprint hashes document paths in their old `.clarity/` form, so verdicts, constitutions
  and memory indexes recorded before the rename stay current.
- **The server's data.** A database migration rewrites the stored workflow ids, step types,
  audit actions and their `then_clarity`/`clarity_mode` details, and session items
  (`brainstorm` and `fidelity_review` chapters, `.clarity/` document paths). Older runs'
  folders keep the definition, state and events they were written with: compose reads `type:
  clarity`, the old workflow ids, skill names, event names and `.clarity/` paths as the new
  ones, so those runs still show, resume and replay.
- **Clients.** `compose clarity` and `compose brainstorm`, and the `/repos/{repo}/clarity…` and
  `/repos/{repo}/brainstorm…` routes, stay as deprecated aliases, and the request fields
  `then_clarity` and `clarity_mode` are still accepted (and ignored); `config.yml`'s
  `clarity:` section is read as `consolidation:`. The old workflow ids still name the
  built-ins (`compose run brainstorm`, `POST /runs {"workflow": "clarity-validate"}`, a `type:
  workflow` step calling `clarity-validate`), unless a workflow of your own has that id.

## Brainstorming

```bash
compose brainstorming [SOURCES...] [--mode chat|interactive] [-d] [--json]
compose brainstorming say "<message>"
compose brainstorming status
```

An optional first phase, for a team with an idea but no documents yet. A brainstorming session is a
conversation, one question at a time, that turns a rough idea into an approved **design
summary**, `.consolidation/design-summary.md`. Fidelity Consolidation then reads that summary as its first source,
and compose checks that every item in it made it into the foundation. A project with good
documents skips it and starts at `compose consolidation`.

The conversation is the `/consolidation-brainstorming` skill, adapted from the `brainstorming` skill of
[obra/superpowers](https://github.com/obra/superpowers) (MIT). It reads the repo and the
sources first, asks one question per message, plays back each part it understood, lays out
two or three approaches for the person to pick from, has a fresh reader check the summary for
what a consolidation author would have to guess, and hands it over for the person's decision. It writes nothing but the
summary: no code, no scaffolding, no other consolidation document.

### The foundation session

The app and the HTTP API run the brainstorming inside one continuous **foundation session** per
project (`src/compose/session/`, routes in [HTTP API](api.md#session)), shared by every
member. Brainstorming and Fidelity Consolidation are chapters of it, and the thread keeps every message,
question, step and decision in order. The CLI `compose brainstorming` keeps working, and its runs
post into the same thread.

- **Structured blocks.** Each turn the brainstorming agent may end with at most one fenced block
  the server parses out of its reply: ` ```compose-question ` (YAML: `select` of `single`,
  `multiple` or `text`, `prompt`, `details`, `options`, `recommended`, `allow_other`) becomes a
  question card; ` ```compose-handoff ` (empty) proposes the handoff. The prose before the
  block is the reply. A malformed block stays prose and is logged, never lost. The agent no
  longer asks "do you approve?".
- **The reviewer.** A handoff proposal first starts a second role, the reviewer
  (`consolidation-brainstorming-review`), as a step of the `brainstorming` workflow. It checks the summary
  for gaps, vague or contradictory items, missing non-goals and anti-goals and the format,
  and, in an existing project, for contradictions with the published documents. It fixes what it
  can itself, and the thread lists each check and fix under "Reviewing the design". A point
  only the person can settle goes back to the Brainstorming as a question card.
- **The handoff card.** When the reviewer is satisfied compose runs the format check and posts
  **Ready for Fidelity Consolidation?** with a read-only recap. **Keep talking** continues the
  Brainstorming; **Start Fidelity Consolidation** records the approval and starts the consolidation run
  (`mixed` mode), credited to whoever clicked. Any project member may decide it; the click is
  the approval, and no message ever decides it by itself.
- **Consolidation.** With published documents from an earlier chapter, Brainstorming starts from
  them and the summary, and Fidelity Consolidation consolidates: it compares the approved design with
  the published documents, finds gaps, overlaps and conflicts, asks where it must, and updates
  only what changes. A project with no published documents is a new project, and Fidelity Consolidation
  drafts every document.
- **While Fidelity Consolidation runs**, its steps appear as a live checklist, its clarifying
  questions as the same cards (an `approval` card still needs its approver), and the documents
  it is changing are marked **Updating...** then **Changed** or **Added**, with a diff against
  the published version. A message while it runs or is paused goes to Fidelity Consolidation; it must
  finish before a new Brainstorming chapter starts. When it finishes, a closing card lists the
  documents it produced and the next step; a failure shows **Retry** (the same run).
- **Messages queue** while Compose is busy and are delivered together as one turn, in arrival
  order. **Stop** pauses and never discards.
- **History.** **New session** archives the thread (readable under History, restorable) and
  ends a brainstorming session that is not working, setting its unapproved design summary aside; queued
  messages are cancelled, never sent later. Earlier brainstorming runs were migrated into one
  archived session per project.

### How a brainstorming session runs

A brainstorming session is a run of the built-in `brainstorming` workflow, on the consolidation branch and
worktree like a consolidation run, and shows in `compose status`, `compose trace` and
`compose cost`. Its `talk` step (`type: conversation`) and `check` step sit in a do-while
of up to 500 turns, followed by `commit`:

- **One turn per message.** Turn 1 runs `/consolidation-brainstorming` with the sources (and, over the
  API, the opening message). Every later turn sends the person's next message and resumes the
  same engine session. Each turn is a step execution with its own cost, tokens, transcript and
  trace. Both sides are in the run's event log: `person_message` (with `by` and the turn) and
  `agent_reply`; a fix turn's request is a `fix_message`. An opening message is turn 1's
  `person_message`, credited to the run's starter.
- **Between turns the run is paused**, waiting for a message:
  `waiting: {step_id: "talk", kind: "message", turn, reply}`, where `turn` is the last turn
  that finished and `reply` its last message. `compose status <run>` shows
  `Waiting for your message (turn n): compose brainstorming say "…"`.
- **Review and handoff.** When the agent judges the understanding is enough it ends its turn
  with a `compose-handoff` block instead of a question. compose then runs the **reviewer**
  (the `consolidation-brainstorming-review` skill, see [The foundation session](#the-foundation-session))
  on the summary, and only when it is satisfied shows the handoff card. The person's decision
  on the card is the approval: **Start Fidelity Consolidation** (CLI: `compose brainstorming handoff
  start`) or **Keep talking**. The skill never sets `status: approved`. Turn 1 never counts as
  approved: no person has spoken yet. The `check` step then checks the file (no model
  involved): the front matter, the IDs, and that no ID of the approved revision has gone. When
  it's clean, compose records the approval itself (`approved_by`, who clicked, `approved_at`
  and `revision`) and the run commits the summary on the consolidation branch and completes.
- **Fix turns.** When the check finds problems in an approved summary, compose sends them to
  the engine as the next turn, with no person (`by: compose`): "Fix only the format of the
  design summary; change no item's meaning", followed by the problems. The person's decision
  stands. After 3 fix turns that leave problems, the run fails with them and the working file
  is set back to `draft`; resuming it gets 3 more.
- **Out of turns.** A conversation that reaches 500 turns without a recorded approval fails
  the run (it doesn't complete without a design summary); the draft is committed on the
  consolidation branch. Abort it with `compose abort <run>` and start a new brainstorming session, which
  continues from the draft.
- **Stopping.** A paused brainstorming session waits as long as needed: come back the next day with
  `compose brainstorming` or `compose brainstorming say "…"`. `compose abort <run>` ends it; the
  draft stays on the consolidation branch and the next brainstorming continues from it.
- **A failed turn** (the engine failed, the server stopped) is rerun with the same message
  and the last good session when the brainstorming is resumed. `compose brainstorming`,
  `compose brainstorming say` and the API's `POST /repos/{repo}/brainstorming` and
  `…/brainstorming/messages` resume a failed brainstorming session by themselves; a message sent then is the
  turn after the rerun one. Sources given to `compose brainstorming` when it continues a paused or
  failed brainstorming are ignored, with a warning: the run keeps the sources it started with.

The `brainstorm` and `clarity` workflows run Claude Code through the Claude Agent SDK
(`engine_options.transport: sdk`, set in each workflow). Their steps, the conversation turns
included, get the same events and final reply as the CLI transport; a `config.yml` setting
for `engines.claude.transport` applies only to the workflows that don't set one.

The engine must be able to continue a session (Claude Code and Copilot both can); an engine
that can't fails turn 1 and says to abort that run (`compose abort <run>`, since the failed
run holds the foundation lock) and use `--mode interactive`.

### Chat and interactive

| Mode | What happens |
|---|---|
| `chat` (default) | prints each reply (`agent>`) and reads your next message at `you>`, one turn per message. Empty input or Ctrl-D leaves the run paused; `/abort` aborts it. Needs a terminal unless `-d`, which returns once the reply is in: answer with `compose brainstorming say "…"` |
| `interactive` | starts Claude Code (or Copilot, when `defaults.engine` is `copilot`) in the consolidation worktree with `/consolidation-brainstorming <sources>`, attached to your terminal, with no per-turn tracking. When the session ends, compose runs the built-in `brainstorming-check` workflow as a tracked run: it checks the summary, records the approval when it is clean, and commits. A summary with problems, or one not approved, is kept as a draft (exit 1) |

`compose brainstorming` continues the repo's paused or failed brainstorming rather than starting
another. A run left waiting for a message exits 0, like a completed one; `--json` gives
`{run_id, turn, reply, status}`. On the CLI, `by` is the repo's git user name (else the OS
user).

`compose brainstorming status` (and `GET /repos/{repo}/brainstorming`) shows the summary (whether it
exists, `draft` or `approved`, its revision, who approved it and when, whether compose
`recorded` the approval, whether a revision is in progress, and how many items of each kind),
the brainstorming in progress and its turn, and `accounted`: whether consolidation's coverage record
accounts for the approved revision. `compose consolidation status` has the same as its
`brainstorming` key, and one line:

```text
Brainstorming: none
Brainstorming: in progress (run run_…, turn 3)
Brainstorming: draft, not approved (finish it with compose brainstorming)
Brainstorming: approved revision 2, not yet accounted for by consolidation
Brainstorming: approved revision 2, accounted for
```

### The design summary

```markdown
---
status: draft            # draft | approved
revision: 1
approved_by: null        # who approved, as compose recorded it
approved_at: null
---
# Word count: design summary

## Intent
Writers want a quick word count for Markdown drafts without opening an editor. …

## Goals
- **G-1** Count the words of a 10 MB Markdown file in under a second.
## Non-goals
- **N-1** No PDF or Word files.
## Anti-goals
- **A-1** Counting Markdown syntax as words.
## Constraints
- **C-1** Python 3.11, standard library only.
## Approaches
A single script, a package with a CLI entry point, or an editor plugin. …
- **D-1** Chose a package with a CLI entry point because it installs with pipx.
## Open for consolidation
- **O-1** Whether code blocks count as words.
```

- **The front matter** has four keys, in this order: `status`, `revision`, `approved_by`,
  `approved_at`. The skill only ever sets `status`. compose alone writes `revision`,
  `approved_by` and `approved_at`, so the record of who approved comes from compose, not the
  model. compose enforces it after every turn (person, fix and turn 1, failed or stopped
  ones too): a change the turn made to any of the three in the working file is put back,
  the body kept byte for byte (event `design_fields_restored` with the `keys`), and while a
  revision is worked on in `design-summary.next.md`, any change to the recorded
  `design-summary.md` is undone byte for byte (event `recorded_summary_restored`). Starting
  a first brainstorming clears an `approved_by`/`approved_at` pair compose didn't record.
- **An approval counts only when compose recorded it**: `status: approved` with `approved_by`
  and `approved_at` set. A file the skill marked approved that compose never recorded (a
  conversation stopped right after approval, or a summary approved by hand outside compose)
  is treated as a draft.
- **Items** are goals (`G-`), non-goals (`N-`), anti-goals (`A-`), constraints (`C-`),
  decisions (`D-`) and open points left for consolidation (`O-`), plus a number, written exactly
  `- **G-1** The text.`: a `-` bullet, the ID alone in bold, then the text. compose reads only
  that shape. The check reports a duplicate ID, an unknown prefix, and near misses that look
  meant as items: a malformed ID (`**G1**`), punctuation inside the bold (`**G-1:**`), or
  another list marker (`* **G-1**`, `1. **G-1**`).
- **IDs are never renumbered, reused or deleted.** A dropped item keeps its line, marked
  `(withdrawn: <reason>)`; consolidation doesn't account for withdrawn items. A new item takes the
  next free number.
- **It is part of the consolidation fingerprint**, so editing an approved summary after a PASS makes
  the verdict not current. It isn't published to `.compose/memory/`: feature work reads the
  consolidation documents, which carry the substance.

### Going back

Run `compose brainstorming` again on a repo whose summary is approved and recorded, even after
consolidation passed, and it revises the summary:

- The revision is worked on in `.consolidation/design-summary.next.md`, a copy of the approved file
  set to `draft`. The approved `design-summary.md` stays untouched while the conversation
  goes on. The conversation starts by playing back what the summary holds and asking what is
  changing.
- `design-summary.next.md` is **excluded from the fingerprint**, so an unfinished revision
  doesn't invalidate a PASS. Fidelity Consolidation never reads it.
- On approval, compose checks that every ID of the approved revision is still there (withdrawn
  is fine, deleted is not), moves the file over `design-summary.md` and sets `revision` to the
  previous one plus 1. The fingerprint changes, the verdict is no longer current, and the
  coverage record's `design.revision` no longer matches, so the next consolidation run must account
  for the new and changed items.
- An abandoned revision (`compose abort <run>`) leaves the approved file as it was; the next
  brainstorming continues from `design-summary.next.md`.

### The foundation lock

Brainstorming and consolidation both write the consolidation branch, so a repo has one active **foundation
run** at a time: a brainstorming session or a consolidation run that is running or paused, or a brainstorming session that
failed (until it is resumed or aborted). Starting a brainstorming session, a consolidation run or a validation
while another holds the lock is refused (exit 1, or 409 over the API) with the fix:

```text
Repo shop already has an active foundation run (run_…, consolidation); answer it, or compose abort run_…
Brainstorming run_… stopped with an error; continue it with compose brainstorming, or compose abort run_…
```

### How consolidation uses the summary

- **As the first source.** When the consolidation worktree has a recorded `design-summary.md`,
  `compose consolidation` passes it to `/consolidation` before the sources you give, without being told
  to. A draft summary (a brainstorming session that never finished) is left out, with a warning: "An
  unapproved design summary from an unfinished brainstorming session is not used; finish it with compose
  brainstorming or remove it".
- **As stated by a person.** A person approved it, so a `G-`, `N-`, `A-` or `C-` item meets
  the manifest's "stated" test for the area it informs: the area is settled with
  `basis: "design-summary.md G-3"` and isn't asked again, unless the item is too vague for it.
  Where an item describes something the code doesn't do yet, that's direction, not a
  conflict; where a `G-`, `N-`, `A-` or `C-` item contradicts what the code already does, it's
  a conflict, raised like any other.
- **Decisions (`D-`)** are choices a person made, not open forks. Each becomes a rule in the
  document that owns it, even where the code does otherwise. An architecture-level decision
  (stack, structure, an integration) is also written as an ADR with status `accepted` that
  cites the item.
- **Open points (`O-`)** on a `person` area become gap questions, unless the sources settle
  them. On a `default` area they're inferred, like any default area, and shown in the review
  question.

### The `design:` coverage section and the verdict

With a recorded summary, `/consolidation` writes a `design:` section in `.consolidation/coverage.yml`, in
`draft`, `apply` and interactive mode, with one entry per item that isn't withdrawn:

```yaml
design:
  revision: 1                  # the summary revision this accounts for
  items:
    - id: G-1
      covered_by: ["goal/requirements.md#performance"]   # a manifest area
    - id: D-1
      covered_by: ["decisions/ADR-001-packaging.md"]     # a document under .consolidation/
    - id: O-1
      questions: ["Q-014"]     # raised, not yet settled
    - id: N-1
      not_applicable: "a non-goal; recorded in goal/problem.md#scope"   # reason required
```

- **`covered_by`** names areas or documents. A target with `#` must be an area ID of the
  effective manifest (the shipped one with `.consolidation/config.yml` applied); one without must
  be a document that exists under `.consolidation/`. compose's own bookkeeping never counts: `design-summary.md`,
  `design-summary.next.md`, `coverage.yml`, `questions.yml` and `verdict.yml`.
- **A design problem** (compose code, no model judgement) is: an item with no entry; an entry
  with none of `covered_by`, `questions` and `not_applicable`; an entry with only `questions`
  (raised, not yet covered); a `covered_by` target or a question that doesn't exist; or a
  `design.revision` that isn't the summary's (a problem of the record as a whole).
- **The verdict.** `record-verdict`, in both the `consolidation` and `consolidation-validate` workflows,
  records FAIL while there is any design problem, even when `/consolidation-validate` said PASS.
  `incomplete` is the model's count plus the number of items with a problem (the record's own
  problems count as one, under the id `-`), and `verdict.yml` lists them as
  `design_problems: [{id, problem}]`.
- **Not the drafting.** The checks after `draft` and `apply` report design problems with the
  other coverage findings and keep going, so a mixed run still asks the questions `O-` items
  need. `compose consolidation check` reports them (`design: G-1: no entry in coverage.yml design`)
  and exits 1.
- **A repo without a recorded summary sees no change**: the same checks, verdict, messages
  and API shapes as before, apart from the `brainstorming` status key.

### Brainstorming, then consolidation, with your standards

Run the brainstorming first, then consolidation. Fidelity Consolidation reads the approved summary without being
asked, so you only pass the standards you want applied:

```bash
compose brainstorming                                    # approve .consolidation/design-summary.md
compose consolidation docs/standards/ https://example.com/our-api-guidelines
```

- **The summary comes first.** An approved, recorded summary is read before any other source.
  A summary from an unfinished brainstorming session is left out.
- **Your standards are sources.** Documents, folders and URLs passed to `compose consolidation` are
  read like any other source. Put team conventions, security rules and test policy there.
- **Best practice fills gaps.** Where the sources are silent, consolidation draws on established
  practice. Those items are marked as inferred and listed for review; they are not treated as
  your rules until you confirm them.
- **Conflicts are asked, not chosen.** When a standard contradicts an approved summary item,
  consolidation asks you. Items the summary settles are not asked about again.
- **Required documents.** `.consolidation/config.yml` decides which documents are required (see
  [Project config](#project-config)), for example to require the security standards or the
  test strategy.

## compose consolidation

```bash
compose consolidation [SOURCES...] [--mode mixed|auto|interactive] [-d] [--json]
```

Sources are paths or URLs (documents, folders, issues), passed to `/consolidation` as given. A
consolidation run is a run like any other: it shows in `compose status`, `compose trace` and
`compose cost`, and through the [HTTP API](api.md). There is one active foundation run per
repo, a consolidation run or a brainstorming session, paused ones included (and a failed brainstorming session): starting
another is refused until you answer it, or `compose abort <run>` (see
[The foundation lock](#the-foundation-lock)). With a recorded design summary, it is read
first. Every consolidation command takes `--repo`; the [CLI reference](cli.md#consolidation-and-build)
lists all options.

### Modes

| Mode | What happens | People |
|---|---|---|
| `mixed` (default) | drafts everything unattended, then asks only what is still open, in rounds, most important first, and applies the answers | answer the questions |
| `auto` | drafts everything from the sources and asks nothing. The verdict is always FAIL; its questions stay in the questions file for a later mixed run or `compose consolidation answer` | none |
| `interactive` | starts Claude Code (or Copilot, when `defaults.engine` is `copilot`) in the consolidation worktree with `/consolidation <sources> interactive`, attached to your terminal (the stage-by-stage conversation). When the session ends, compose runs `consolidation-validate` as a tracked run | the whole conversation |

`interactive` needs a terminal and can't be detached; the API offers `mixed` and `auto` only.

In every mode the skills ask a person only what a person must answer: intent and priorities,
facts only you hold (real users, numbers, deadlines, owners), trade-offs that are yours to own,
conflicts the sources can't settle, and confirmations or approvals. Whatever they can work out
from the sources, the code, the other documents or established practice, they write down
themselves, marked as inferred, and list in the review question so you can correct it.

### How mixed works

A `mixed` run is the built-in `consolidation` workflow:

1. **draft** (`/consolidation <sources> draft`): reads every source and the code once, proposes the
   setup (`.consolidation/config.yml`: which documents are mandatory, which don't apply, who
   approves), scaffolds and drafts every document, rates every area of every document, and
   writes questions for the areas only a person can settle (see
   [Areas and the coverage record](#areas-and-the-coverage-record)). Only **mandatory**
   documents raise questions. compose then checks the record and the questions, and reports
   what it finds in the run summary without failing the run.
2. **Rounds**, at most 4: the `questions` step asks the pending questions, then **apply**
   (`/consolidation apply`) applies the answers and raises the next ones. The loop repeats while
   questions other than approvals are pending. The questions come in this order:
   - **setup**: confirm or correct the proposed mandatory set, N/A list and approvers;
   - **gap** and **conflict**: the areas that need a person, sources that contradict each
     other, unresolved blocking open questions, and decisions (ADRs) still to be made, at
     most 10 per round. Your answer to a decision question accepts the ADR in your name;
   - **review**: once nothing else is pending, one summary of the whole foundation, listing
     everything that was inferred and not asked, answered `confirm` or with corrections. `confirm` marks every mandatory document complete (or
     n/a with its reason);
   - **approval**: after a confirmed review, one per configured approver.
3. **memory**: compose publishes the documents to `.compose/memory/` and writes its index,
   stamped with the consolidation fingerprint (see [The published memory](#the-published-memory)).
   No model is involved.
4. **validate** (`/consolidation-validate`); compose records the verdict, commits, and on PASS merges
   (see [The consolidation branch](#the-consolidation-branch)).

On a terminal in the foreground, compose asks each question there: it shows the question,
its details as bullets, the numbered options and the recommendation. You answer with a
number, your own words (any question but an approval), or Enter for the recommendation.
compose sends a desktop notification when it starts asking. Otherwise (`-d`, `--no-interactive`,
the API) the run **pauses** at the questions step until they're answered.

Approvals never hold a run. A run doesn't wait for an absent approver: when only approvals are
pending, the loop ends, and the run validates (FAIL, unapproved) and commits. The approver
answers later with `compose consolidation answer`, and the next `compose consolidation` applies the
approval and validates again.

### The questions file

`.consolidation/questions.yml`, in the consolidation worktree, is how the unattended phases talk to
people. Skills write the questions; compose writes only `answer`, `answered_by` and
`answered_at`. It's a companion file: created from a template, never validated, and not part
of the fingerprint.

```yaml
questions:
  - id: Q-007                      # stable, never reused
    round: 2                       # the draft/apply pass that raised it
    kind: gap                      # setup | gap | conflict | review | approval
    document: product/prd.md       # null for setup questions
    area: "product/prd.md#personas"  # gap and conflict questions: the area it settles
    question: "The PRD says 3 user roles; the code has 2. Which is right?"
    details:                       # optional: supporting points, shown as bullets
      - "prd.md lists admin, editor and viewer."
      - "The code only checks admin and viewer."
    options: ["3 roles (PRD)", "2 roles (code)"]   # may be empty: free text
    recommended: "3 roles (PRD)"   # may be null
    free_text: true                # false: the answer must be one of the options
    approver: null                 # approval questions only: who must answer
    answer: null
    answered_by: null
    answered_at: null              # ISO date-time
```

- A question is **pending** while `answer` is null and it isn't marked `obsolete: true`.
- **Rounds carry over**: a new pass numbers its round after the highest in the file. `draft`
  keeps older pending questions that still apply and marks the rest obsolete, so the
  questions of an auto run are asked by the next mixed run.
- **Text values are quoted**, as above. compose reads the file with YAML 1.2 booleans, so an
  unquoted `No` or `yes` stays text, and numbers in `options` become text. When an unquoted
  list split an option at its commas, and `recommended` names the whole option, compose joins
  it back together.
- **Answers are checked**: with `free_text: false` the answer must be one of `options`.
  Setup, gap, conflict and review questions are free text. Approval questions take `approve`
  or `reject`, and only from their `approver`. A batch of answers is recorded all or nothing.
- The skills may add their own keys (`applied`, `hashes`); compose keeps them.
- A gap or conflict question names the **area** it settles, and an area has one pending
  question at a time (see below).

### Areas and the coverage record

Two runs over the same project should ask about the same things. So what becomes a question
is decided by rules in the manifest, the same on every run, and not by how one run happens
to read the material.

Every document in the manifest lists its **areas**: the points it must settle. An area's
full id is `<document>#<area>`, for example `goal/requirements.md#stack`. Each area has an
`ask` rule:

| `ask` | When a source, the code or an earlier answer states it | When nothing states it |
|---|---|---|
| `person` | settled | needs a person: a gap question is raised |
| `default` | settled | inferred, marked as inferred, and never asked |

The `person` areas are what only a person can supply: the problem, scope and success
criteria, the primary users, the stack, data protection, compliance, testing, the approach,
the deployment target, product goals and scope boundaries, the design system, API
authentication and versioning, data retention, and what an AI agent may not do without
approval. Everything else is a `default` area.
When nothing states a `default` area and nothing supports an inference, the document says
so in plain words ("No availability target is set.") and nothing is invented. A `default`
area gets a question in one case only: a conflict.

Three rules keep the questions the same from run to run:

- **What counts as stated.** Each `person` area has a `stated` test in the manifest, for
  example "a source gives at least one criterion with a measurable target or a pass/fail
  check" for the success criteria. The area is settled only when the test is met; a good
  guess is not enough.
- **What a conflict is.** A source that describes the application as it is now says the
  opposite of the code, or of another such source, about the same fact. A plan, roadmap,
  design note or changelog that differs from the code is not a conflict, and neither is a
  source that is silent or less detailed. The question is raised on the area that covers
  the disputed fact.
- **What a decision is.** An ADR is written, and asked about, only for an open fork: nothing
  is built on any option yet, the options lead to materially different builds, and a source
  raises the choice or a feature can't be planned without it. A choice the code already
  makes is a rule in the document that owns it and is never asked.

In `draft` and `apply`, `/consolidation` rates every area and writes the result to
`.consolidation/coverage.yml`:

```yaml
areas:
  - area: "goal/requirements.md#stack"
    status: settled            # settled | inferred | needs-person | not-applicable
    basis: "pyproject.toml: Python 3.12, FastAPI, SQLAlchemy"
    questions: []              # the questions raised for it while it needs a person
    round: 1                   # the round that last changed this entry
documents:                     # each document's body hash when the run ended
  goal/requirements.md: "3b18e5…"
```

- **The record is kept between runs.** A later run rates an area again only when new
  material informs its document, an answer was applied to it, or a person edited the
  document (its body hash changed). What an earlier run settled or inferred is not reopened.
- **Inferred areas are shown in the review question**, so you see every assumption once and
  can correct it.
- **At most 10 gap and conflict questions are raised per round** (`question_cap` in the
  manifest): conflicts first, then blocking open questions, decisions, and the other areas
  in manifest order. An area over the cap is raised in the next round; an `auto` run names
  the ones it left.
- **Two areas hold several items**, with one question each: blocking open questions and
  decisions (ADRs).
- The file is a companion, like the questions file: created from a template, committed on
  the consolidation branch, never validated, not published to `.compose/memory/` and not part of
  the fingerprint. `interactive` mode doesn't use it.

To change what is asked in a project, set the rule in `.consolidation/config.yml`:

```yaml
areas:
  goal/requirements.md#performance: {ask: person}    # always ask for the target
  data/data-model.md#retention: {ask: default}       # don't ask
```

A custom document may declare its own `areas`; without them, each of its required sections
is one `default` area.

`compose consolidation check` checks the record and the pending questions against these rules, with
no model call: every area is rated, a `settled` or `inferred` area says where it comes from,
every gap and conflict question names an area that needs a person, an area has one pending
question, the cap holds, and every document has its hash. `/consolidation` runs it before it
finishes and fixes what it reports. compose runs the same check after `draft` and after each
`apply`; problems are listed in the run summary ("Question checks: 2 problems") and never
fail the run. `compose consolidation status` shows the areas by rating.

### Answering

Answers are repo-level: they're written into the questions file whether or not a run is
waiting. When a consolidation run is paused on questions and nothing it asked is pending any more
(approvals aside), recording the answer resumes it. Otherwise the next `compose consolidation` run
applies the answers.

- **CLI:**

  ```bash
  compose consolidation questions                       # id, kind, document, options, recommendation
  compose consolidation answer Q-007 "3 roles (PRD)"    # --by defaults to your git user name
  compose consolidation answer Q-012 approve --by "Ana Silva"
  ```

  `--no-resume` records without resuming; `-d` resumes in the background.
- **API:** `GET /repos/{repo}/consolidation/questions`, then
  `POST /repos/{repo}/consolidation/answers` with `{"answers": {"Q-007": "3 roles (PRD)"}, "by":
  "Rui"}`. A paused run also lists what it waits for under `waiting.questions` in
  `GET /runs/{run}`. See [api.md](api.md).
- **Claude Code:** `/consolidation` (or `/consolidation mixed`) in your own checkout drafts, asks the
  pending questions in the conversation, records the answers in the file, and applies them,
  until nothing is pending.

### The consolidation branch

Fidelity Consolidation runs work in a dedicated worktree, `~/.compose/worktrees/<repo>/consolidation`, on a branch
named `consolidation` (config `consolidation.branch` in `~/.compose/config.yml`), created from the default
branch the first time.

- **Before a run**, compose merges the default branch into `consolidation`. A conflict refuses the
  run, naming the files, and leaves the branch untouched.
- **Commits.** Whenever a consolidation or consolidation-validate run pauses, completes, fails or is
  aborted after changing `.consolidation/` or `.compose/memory/`, compose commits those paths only, on
  the consolidation branch, as `consolidation: <mode> run <run id>`. It never commits anything else.
- **Auto-merge on PASS.** When a run records PASS, compose fast-forwards the local default
  branch to `consolidation`. If the default branch moved during the run, it's merged into `consolidation`
  first; a conflict, or a PASS that no longer holds on the merged content, merges nothing.
  When the default branch is checked out (usually your own checkout), compose fast-forwards it
  there, but only if that checkout has no uncommitted changes under `.consolidation/` or
  `.compose/memory/`. Otherwise the run reports **PASS — merge pending** with the reason.
- **`compose consolidation merge`** (`POST /repos/{repo}/consolidation/merge`) retries the merge with the
  same rules, once you've cleaned up. It exits 1 (409) while the merge is still pending.
- **No push.** Push the default branch yourself when ready.

Builds branch from the default branch, so they only ever see a foundation that passed.

### Verdict and fingerprint

- The **consolidation fingerprint** is a hash over the files under `.consolidation/`, leaving out
  `verdict.yml`, `questions.yml`, `coverage.yml`, `design-summary.next.md` (a revision of the
  design summary in progress), `failures/brainstorming/` and `prototypes/`. It's the same for
  a branch and a worktree with the same content.
- After `/consolidation-validate`, compose reads its last line (`CONSOLIDATION: PASS` or
  `CONSOLIDATION: FAIL (<n> incomplete)`; anything else counts as FAIL) and records
  `.consolidation/verdict.yml`: `{result, incomplete, fingerprint, run_id, at}`. A verdict is
  **current** while its fingerprint matches the documents. With a recorded design summary,
  any design problem turns it into FAIL and adds `design_problems` (see
  [The `design:` coverage section and the verdict](#the-design-coverage-section-and-the-verdict)).
- `compose consolidation validate` (`POST /repos/{repo}/consolidation/validate`) runs `/consolidation-validate`
  as a tracked run, records the verdict and, on PASS, publishes the memory files, commits
  and merges. It exits 1 on FAIL.
- `compose consolidation status` shows all of it without a model call: each document's status, the
  verdict and whether it's current, the pending questions, whether the constitution is
  current, the active run, and whether `compose build` would start.

### The published memory

`.consolidation/` is where the foundation is drafted and approved. Feature work never reads it.
After a consolidation run, compose publishes the foundation to `.compose/memory/`, and that folder
is the only place the `compose-*` skills read:

- **One file per document**, at the same path (`.compose/memory/goal/requirements.md`). The
  front matter is omitted and the document body is published unchanged; compose does not add
  a generated-source comment. Documents marked n/a aren't published, and only accepted ADRs are.
- **`feature-ideas.md`**, from the `## Feature ideas` section of the consolidation notes.
- **A published API spec**, when `contracts/api.md` names one that lives under `.consolidation/`.
- **The index**, `.compose/memory/constitution.md`. It has one row per file: what the file
  holds (with the rule IDs in it), when to read it, and its standing.

compose does not add a generated-source comment to any published file, including
`feature-ideas.md`.

```text
<!-- memory-index: <fingerprint> -->
# Project memory

| File | Holds | Read | Standing |
|---|---|---|---|
| goal/requirements.md | The rules every feature must meet… IDs: NFR-001…NFR-014. | always at: specify, clarify, plan, tasks, implement, analyze | binding |
| product/ux-standards.md | UI rules… | always at: analyze; when: the feature has a user interface | binding |
```

A feature step reads the index, opens the files that name it under **always at**, and opens
the others only when their **when** fits the feature. `binding` files (complete documents,
accepted ADRs) are rules; `draft` files are hints.

What each row says comes from the shipped manifest. A custom document declares its own in
`.consolidation/config.yml`:

```yaml
documents:
  ops/runbook.md:
    # template, required_sections, depends_on … as before
    memory:
      summary: "Alerts, on-call steps and how to roll back a release."
      read_at: [tasks, analyze]        # specify, clarify, plan, tasks, implement, analyze
      read_when: "the feature changes how the application is deployed or operated"
```

Publishing is plain copying: it costs nothing and the same documents always give the same
files. The folder is generated, so don't edit it: change the consolidation documents and run
`compose consolidation validate`. compose removes the files it published earlier and no longer
produces, and leaves alone anything else you keep in the folder.

**Upgrading.** A repo whose constitution was written by an earlier compose (its first line
is `<!-- generated-from-clarity: … -->`) has no memory files. `compose build` refuses there
with "The constitution is out of date with consolidation"; one `compose consolidation validate` run
publishes the memory and clears it.

## compose build

```bash
compose build "Wishlist for signed-in users" [--workflow id] [-i k=v ...] [--feature NNN-name] [-d] [--auto-approve]
```

`compose build` (`POST /repos/{repo}/builds`) runs the default workflow (`defaults.workflow`,
`automated` unless you change it) on a new feature, with the description as its spec (`compose run` is the same without the shortcut: you name the
workflow and give every input yourself with `-i`). First
comes the **pre-run check**, which `compose run` and `POST /repos/{repo}/runs` also apply to
every feature run. It reads the **local default branch**, the one feature worktrees branch
from, not your checkout. A repo has **started consolidation** when its default branch has
`.consolidation/`, or a `consolidation` branch exists.

| Situation | Result |
|---|---|
| Fidelity Consolidation not started | Starts, with a warning: building on a guessed constitution. Run `compose consolidation` for a confirmed foundation |
| Started, `.consolidation/` not on the default branch | Refuses: consolidation is in progress on branch `consolidation`. Fix: `compose consolidation`; or, when the branch has a current PASS that wasn't merged, `compose consolidation merge` |
| No verdict, FAIL, or a verdict for other content than the default branch's | Refuses: the foundation doesn't pass (or changed since it was validated). Fix: `compose consolidation validate` |
| The constitution's stamp isn't the default branch's fingerprint | Refuses: the constitution is out of date with consolidation. Fix: `compose consolidation validate` |
| All current and PASS | Starts |

`--auto-approve` (`-y`) approves gates and hook confirmations automatically, so a build can
run unattended (also with `-d`). It takes `approve`, or `install` at the skills gate (the first
option that isn't `reject`), and prints a `✓ auto-approved` line for each. A gate with no
`reject` option still waits, and consolidation questions still wait for their approver.

A refusal happens before any run exists: exit 1 on the CLI, 409 from the API with
`problems: [{message, fix}]`. When the local default branch is behind its upstream (as far as
git already knows), the message says to pull first: consolidation merged on the remote reaches
builds only after a pull. Warnings go to stderr on the CLI, and under `warnings` in JSON and
API responses.

**Without consolidation**, builds work as before: the warning says the foundation is a guessed
constitution, and if the default branch has none, the workflow's constitution step creates one
unattended.

## The consolidation skills by hand

```text
/consolidation                                  # mixed: draft, ask what's open here, apply
/consolidation docs/prd.md docs/rfc.md          # or from documents you already have
/consolidation https://github.com/org/repo/issues/12 mandatory: PRD, API, setup guide only
/consolidation docs/ interactive                # the stage-by-stage conversation
/consolidation docs/ auto                       # draft everything unattended, confirm later
/consolidation-validate                         # check; last line is CONSOLIDATION: PASS or FAIL
/consolidation-approve product/prd.md           # an approver signs off
```

`/consolidation` is the only command you need. It calls the other skills itself, in order. You can
also run any of them on its own to rework one document. Run by hand in your own checkout,
nothing is tracked or committed: you commit yourself, and the [pre-run check](#compose-build)
then reads what you merged into the default branch.

## The flow

This is the whole process, as `/consolidation interactive` walks through it with you. `draft` and
`apply` run the same steps unattended, raising questions instead of asking them.

| Step | What happens |
|---|---|
| 0. Assess | Reads `.consolidation/` and works out where things stand. Resumes at the first unfinished step. |
| 1. Inputs | Reads every supplied document, folder or URL, and scans the code, **once**. Writes an inputs summary (what each source informs, and any conflicts) to `.consolidation/notes.md`. |
| 2. Configure | `consolidation-configure` agrees with you which documents are mandatory, which don't apply and why, any custom documents, and who approves what. The result is `.consolidation/config.yml`. |
| 3. Scaffold | Creates only the documents this project needs, from the templates. Documents you removed from the mandatory set are not created. |
| 4. Infer | Drafts every document your inputs inform. Existing OpenAPI/GraphQL files and database schemas are reused, not retyped. Gaps and conflicts are left as notes to ask about. |
| 5. Stages | goal → solution → failures → architecture + ADRs → product → technical → summaries. Each stage runs its skills, which ask only about gaps, and then you confirm the whole stage at once. |
| 6. Recheck | One pass over documents that went stale or were edited, to re-confirm or revise them. |
| 7. Approve | Sign-offs, always last. Only the approver in the conversation can approve, for their own name. |
| 8. Validate | `consolidation-validate` prints the report and `CONSOLIDATION: PASS` or `CONSOLIDATION: FAIL (n incomplete)`. |

Everything is saved as it goes. If you stop at any point, the next `/consolidation` picks up where
you left off. New material on a re-run updates drafts freely. For confirmed documents,
`/consolidation` shows what would change and asks first.

`auto` runs steps 0–4 and the drafting part of step 5 without questions. It never marks
anything complete or N/A, and never approves, so its report always fails. The report lists
what needs a person.

## The documents

| Document | Skill | Notes |
|---|---|---|
| `goal/problem.md` | consolidation-problem | Can't be N/A or removed |
| `goal/stakeholders.md` | consolidation-problem | |
| `goal/requirements.md` | consolidation-problem | Non-functional requirements `NFR-###`, constraints `CON-###`, standards `STD-###`. No functional requirements. Can't be N/A or removed |
| `goal/open-questions.md` | consolidation-problem | Each question has Status, Strategy, **Blocking** |
| `goal/glossary.md` | consolidation-glossary | Optional. The domain terms, one name and one meaning each |
| `solution/solution.md` | consolidation-solution | |
| `failures/failures.md` | consolidation-failure-brainstorming → -analysis → -management | Six "thinkers" brainstorming in parallel |
| `failures/fmea.md` | consolidation-fmea | Optional. An FMEA worksheet built from the failure documents: function, failure mode, effect, cause, current controls, severity and recommended action per row. Add it with `mandatory.add` |
| `solution/architecture.md` | consolidation-architecture | System architecture document, with a mermaid threat model |
| `decisions/index.md` + `ADR-NNN-*.md` | consolidation-decision | One file per decision |
| `product/prd.md` | consolidation-prd | Product brief: users, goals `G-###`, scope boundaries, product principles. No features |
| `product/ux-standards.md` | consolidation-ux-standards | Navigation, interaction patterns, accessibility, design system, state conventions. No screens |
| `product/ai-behaviour.md` | consolidation-ai-behaviour | Optional. Where the application itself calls a model, how output is evaluated, limits and fallbacks |
| `contracts/api.md` | consolidation-api-contracts | API conventions. An optional `spec:` names a published OpenAPI/GraphQL contract the app must keep |
| `contracts/integrations.md` | consolidation-integrations | Optional. The external systems the application calls, their limits and failure handling |
| `data/data-model.md` | consolidation-data-model | Core entities (`erDiagram`) and data rules. No feature tables |
| `ops/setup-guide.md` | consolidation-setup-guide | Never contains secret values |
| `engineering/conventions.md` | consolidation-conventions | Repository layout, patterns to follow (each with a real file) and to avoid, naming and style |
| `quality/test-strategy.md` | consolidation-test-strategy | Test levels, what each change must include, test data, quality gates, definition of done |
| `engineering/security-standards.md` | consolidation-security-standards | Optional. Secure coding rules, access rules, dependency and licence policy, security testing |
| `ops/delivery.md` | consolidation-delivery | Optional. Branching, release, rollback, observability, alerts and runbook |
| `engineering/agent-guardrails.md` | consolidation-guardrails | What an AI agent may do alone, what needs a person, protected paths, limits and review |
| `solution/solution-summary.md` | consolidation-architecture | |
| `summary.md` | consolidation-message | |

Blocking open questions are investigated with `consolidation-discovery-prototype` (in
`.consolidation/prototypes/`, disposable), `consolidation-discovery-research` or `consolidation-problem`,
depending on their strategy. `notes.md`, `observations.md` and `goal/resolved-questions.md` are
kept alongside but not validated.

The templates live outside the skills, in `.compose/templates/consolidation/`, next to
`manifest.yml`, which lists every document with its required sections, dependencies and
producing skill. Installs refresh the manifest. Templates are only added when missing, so local
edits to them survive.

## Front matter

Every document starts with:

| Field | Meaning |
|---|---|
| `status` | `draft`, `complete` (after your confirmation) or `n/a` |
| `reason` | Why it's N/A. Required when `status: n/a` |
| `depends_on` | The upstream documents |
| `reviewed.hash` | Fingerprint of the body when it was confirmed |
| `reviewed.deps` | Fingerprints of the upstream documents at that moment |
| `sources` | The supplied documents or URLs its content came from |
| `approvals` | `{by, at, hash}` entries, written only by `consolidation-approve` |

A fingerprint is the git blob hash of the text after the front matter:

```bash
awk 'n>=2; /^---$/ && n<2 {n++}' .consolidation/product/prd.md | git hash-object --stdin
```

Because only the body is hashed, confirming or approving a document never changes its
fingerprint. Nothing needs committing for the checks to work.

## Project config

`.consolidation/config.yml` belongs to the project: commit it, and installs never touch it.
`consolidation-configure` writes it, and every key is optional:

```yaml
setup: dynamic                   # or static; see below
mandatory:
  add: [ops/runbook.md]
  remove: [product/ux-standards.md]
not_applicable:
  data/data-model.md: "Stateless service, no persistence"
documents:                       # project-specific documents
  ops/runbook.md:
    template: .consolidation/templates/runbook.md
    required_sections: [Alerts, Rollback]
    depends_on: [solution/architecture.md]
    produced_by: consolidation         # /consolidation drafts it itself
    walk_after: ops/setup-guide.md
approvals:
  product/prd.md: [Ana Silva]
  decisions/*: [Rui Costa]       # every ADR
areas:                           # change which points /consolidation asks a person about
  goal/requirements.md#performance: {ask: person}
stale_fails: false
```

### Optional documents

Six shipped documents are left out unless the config adds them under `mandatory.add`:
`failures/fmea.md`, `goal/glossary.md`, `product/ai-behaviour.md`,
`contracts/integrations.md`, `engineering/security-standards.md` and `ops/delivery.md`.
`consolidation-configure` proposes each one when the material calls for it.

### FMEA

`failures/fmea.md` is an optional shipped document: a Failure Mode and Effects
Analysis worksheet, for regulated or safety-related work and audits that expect the classic
table. It is left out unless the config adds it:

```yaml
mandatory:
  add: [failures/fmea.md]
fmea:
  scores: false                  # true adds S, O, D and the risk priority number
```

`consolidation-fmea` builds it from the analysed failure modes and their management plans, one
row per failure mode and cause (`FM-001`, …), each linking its failure document. It adds
nothing the failure documents don't say; when they change, the worksheet is regenerated.
Scores are off by default, because the failure skills don't rank by severity times
likelihood. With `scores: true`, each row is scored 1–10 for severity, occurrence and
detection, and a person confirms the occurrence and detection scores.

### Setup mode

`setup` says how the list of required documents is decided:

- `dynamic` (the default, also with no file): `/consolidation` asks a person first. The setup
  question lists every document, included or left out, and the person confirms or changes
  the list. A brief that names the documents only shapes the proposal; it never counts as
  the answer. The agreed list is written to the file, so later runs ask again only when
  compose ships a new document.
- `static`: `/consolidation` asks nothing about the setup and follows the file as written. Use it
  when the list is decided up front, or in a pipeline with nobody to answer.

The file starts as a commented starter with an example for every key, including the full
list of shipped documents; `consolidation-configure` keeps those comments when it edits the file.

## Validation

`/consolidation-validate` reads only. For each mandatory document it reports the first state that
applies:

| State | Fails? | Meaning |
|---|---|---|
| missing | yes | No file |
| n/a | no | Not applicable, with a reason. **invalid-n/a** (no reason, or a document that can't be N/A) fails |
| draft | yes | `status: draft`, placeholder text left, or a required section missing or empty |
| edited | yes | Complete, but the body changed after it was confirmed |
| blocked | yes | An unresolved open question marked Blocking: yes, or an ADR that is `proposed` or `reconsider` |
| unapproved | yes | A configured approver hasn't approved the current content |
| complete | no | None of the above |
| stale | warning | An upstream document changed after this one was confirmed. Fails with `stale_fails: true` |

The last line is always `CONSOLIDATION: PASS` or `CONSOLIDATION: FAIL (<n> incomplete)`, so you can gate
on it:

```bash
claude -p "/consolidation-validate" | tail -n 1 | grep -qx 'CONSOLIDATION: PASS'
```

The checks are applied by the model following the skill's rules, consistently but not byte
for byte, so treat this as a review gate rather than a compiler.

## Approvals

Approvals are a recorded sign-off. They're an honor system, not proof of identity. List
approvers per document under `approvals` in the config. `consolidation-approve` asks who is
approving, checks the name against the list, requires an explicit "I approve …", and records
the name, the date and the document's current fingerprint. Any later edit voids that approval.
Drafts, edited documents and stale documents can't be approved.

## How compose uses consolidation

When a repo has a consolidation foundation, the compose skills follow its published memory. They
read the index, and the shared guide `.compose/templates/compose/consolidation.md` says how:

| compose step | Takes from the memory files |
|---|---|
| `/compose-constitution` | Nothing: the constitution is the generated index, and the skill leaves it alone. |
| `/compose-specify`, `/compose-clarify` | Actors, goals and scope boundaries. The spec's `Serves:` line cites goals and rules, and it doesn't ask what consolidation answers. Its own `FR-###` are per feature. |
| `/compose-plan` | Stack and components from the architecture and accepted ADRs, which aren't researched again. Contracts, data and screens follow the conventions. A **Fidelity Consolidation check** table sits next to the constitution check. |
| `/compose-tasks` | Tasks for failure mitigations touching the feature, tests the standards require, and setup steps. |
| `/compose-implement`, `/compose-converge`, `/compose-bug-fix` | The binding rules (requirements, constraints, standards, accepted ADRs) the code must keep. |
| `/compose-analyze` | Reads every file. Flags breaking a binding rule or accepted ADR as critical. |

`complete` documents and `accepted` ADRs are binding, drafts are hints, and `n/a` documents are
skipped. compose never edits `.consolidation/`. A conflict is raised (or, in a headless run, recorded
as `Fidelity Consolidation conflict:`), and a new application-wide decision is proposed for
`/consolidation-decision`.
