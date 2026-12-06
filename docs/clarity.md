# Clarity and build

compose is a software factory with three phases:

1. **`compose brainstorm`, the idea (optional).** A conversation, one question at a time,
   that turns a rough idea into an approved design summary, `.clarity/design-summary.md`,
   whose every item clarity then accounts for. See [Brainstorm](#brainstorm).
2. **`compose clarity`, the foundation.** It settles the application's **why**, its **rules**
   and its **how** once: the problem, stakeholders, non-functional requirements, constraints
   and standards, open questions, solution, failure analysis, architecture, ADRs, product
   brief, UX standards, API conventions, domain model and data rules, setup guide and
   summaries, in `.clarity/`. This is where people are involved: they answer questions,
   confirm the foundation and approve it.
3. **`compose build`, delivery.** It specifies and builds features autonomously, one at a
   time, inside that foundation.

```bash
compose brainstorm               # optional: talk the idea through into a design summary
compose clarity docs/            # draft from the summary and your documents, then answer what's open
compose clarity status           # documents, verdict, questions, whether a build can start
compose build "Wishlist for signed-in users"
```

Clarity never holds the **what** of a feature: functional requirements, feature lists,
screens, endpoints or feature tables. compose defines those one feature at a time
(`/compose-specify`, then `/compose-plan`), inside clarity's rules. See
[How compose uses clarity](#how-compose-uses-clarity).

The work itself is done by the clarity skills, Claude Code skills adapted from
[microsoft/clarity-agent](https://github.com/microsoft/clarity-agent) (MIT): plain Markdown
instructions plus data files, with no runtime. compose orchestrates them as tracked runs; it
doesn't reimplement them. They also work by hand in Claude Code (see
[The clarity skills by hand](#the-clarity-skills-by-hand)). compose installs them alongside its
own skills, with `compose init` and in every run's worktree.

## Brainstorm

```bash
compose brainstorm [SOURCES...] [--mode chat|interactive] [-d] [--json]
compose brainstorm say "<message>"
compose brainstorm status
```

An optional first phase, for a team with an idea but no documents yet. A brainstorm is a
conversation, one question at a time, that turns a rough idea into an approved **design
summary**, `.clarity/design-summary.md`. Clarity then reads that summary as its first source,
and compose checks that every item in it made it into the foundation. A project with good
documents skips it and starts at `compose clarity`.

The conversation is the `/clarity-brainstorm` skill, adapted from the `brainstorming` skill of
[obra/superpowers](https://github.com/obra/superpowers) (MIT). It reads the repo and the
sources first, asks one question per message, plays back each part it understood, lays out
two or three approaches for the person to pick from, has a fresh reader check the summary for
what a clarity author would have to guess, and hands it over for the person's decision. It writes nothing but the
summary: no code, no scaffolding, no other clarity document.

### The foundation session

The app and the HTTP API run the brainstorm inside one continuous **foundation session** per
project (`src/compose/session/`, routes in [HTTP API](api.md#session)), shared by every
member. Brainstorm and Fidelity Review are chapters of it, and the thread keeps every message,
question, step and decision in order. The CLI `compose brainstorm` keeps working, and its runs
post into the same thread.

- **Structured blocks.** Each turn the brainstorm agent may end with at most one fenced block
  the server parses out of its reply: ` ```compose-question ` (YAML: `select` of `single`,
  `multiple` or `text`, `prompt`, `details`, `options`, `recommended`, `allow_other`) becomes a
  question card; ` ```compose-handoff ` (empty) proposes the handoff. The prose before the
  block is the reply. A malformed block stays prose and is logged, never lost. The agent no
  longer asks "do you approve?".
- **The reviewer.** A handoff proposal first starts a second role, the reviewer
  (`clarity-brainstorm-review`), as a step of the `brainstorm` workflow. It checks the summary
  for gaps, vague or contradictory items, missing non-goals and anti-goals and the format,
  and, in an existing project, for contradictions with the published documents. It fixes what it
  can itself, and the thread lists each check and fix under "Reviewing the design". A point
  only the person can settle goes back to the Brainstorm as a question card.
- **The handoff card.** When the reviewer is satisfied compose runs the format check and posts
  **Ready for Fidelity Review?** with a read-only recap. **Keep talking** continues the
  Brainstorm; **Start Fidelity Review** records the approval and starts the clarity run
  (`mixed` mode), credited to whoever clicked. Any project member may decide it; the click is
  the approval, and no message ever decides it by itself.
- **Consolidation.** With published documents from an earlier chapter, Brainstorm starts from
  them and the summary, and Fidelity Review consolidates: it compares the approved design with
  the published documents, finds gaps, overlaps and conflicts, asks where it must, and updates
  only what changes. A project with no published documents is a new project, and Fidelity Review
  drafts every document.
- **While Fidelity Review runs**, its steps appear as a live checklist, its clarifying
  questions as the same cards (an `approval` card still needs its approver), and the documents
  it is changing are marked **Updating...** then **Changed** or **Added**, with a diff against
  the published version. A message while it runs or is paused goes to Fidelity Review; it must
  finish before a new Brainstorm chapter starts. When it finishes, a closing card lists the
  documents it produced and the next step; a failure shows **Retry** (the same run).
- **Messages queue** while Compose is busy and are delivered together as one turn, in arrival
  order. **Stop** pauses and never discards.
- **History.** **New session** archives the thread (readable under History, restorable) and
  ends a brainstorm that is not working, setting its unapproved design summary aside; queued
  messages are cancelled, never sent later. Earlier brainstorm runs were migrated into one
  archived session per project.

### How a brainstorm runs

A brainstorm is a run of the built-in `brainstorm` workflow, on the clarity branch and
worktree like a clarity run, and shows in `compose status`, `compose trace` and
`compose cost`. Its `talk` step (`type: conversation`) and `check` step sit in a do-while
of up to 500 turns, followed by `commit`:

- **One turn per message.** Turn 1 runs `/clarity-brainstorm` with the sources (and, over the
  API, the opening message). Every later turn sends the person's next message and resumes the
  same engine session. Each turn is a step execution with its own cost, tokens, transcript and
  trace. Both sides are in the run's event log: `person_message` (with `by` and the turn) and
  `agent_reply`; a fix turn's request is a `fix_message`. An opening message is turn 1's
  `person_message`, credited to the run's starter.
- **Between turns the run is paused**, waiting for a message:
  `waiting: {step_id: "talk", kind: "message", turn, reply}`, where `turn` is the last turn
  that finished and `reply` its last message. `compose status <run>` shows
  `Waiting for your message (turn n): compose brainstorm say "…"`.
- **Review and handoff.** When the agent judges the understanding is enough it ends its turn
  with a `compose-handoff` block instead of a question. compose then runs the **reviewer**
  (the `clarity-brainstorm-review` skill, see [The foundation session](#the-foundation-session))
  on the summary, and only when it is satisfied shows the handoff card. The person's decision
  on the card is the approval: **Start Fidelity Review** (CLI: `compose brainstorm handoff
  start`) or **Keep talking**. The skill never sets `status: approved`. Turn 1 never counts as
  approved: no person has spoken yet. The `check` step then checks the file (no model
  involved): the front matter, the IDs, and that no ID of the approved revision has gone. When
  it's clean, compose records the approval itself (`approved_by`, who clicked, `approved_at`
  and `revision`) and the run commits the summary on the clarity branch and completes.
- **Fix turns.** When the check finds problems in an approved summary, compose sends them to
  the engine as the next turn, with no person (`by: compose`): "Fix only the format of the
  design summary; change no item's meaning", followed by the problems. The person's decision
  stands. After 3 fix turns that leave problems, the run fails with them and the working file
  is set back to `draft`; resuming it gets 3 more.
- **Out of turns.** A conversation that reaches 500 turns without a recorded approval fails
  the run (it doesn't complete without a design summary); the draft is committed on the
  clarity branch. Abort it with `compose abort <run>` and start a new brainstorm, which
  continues from the draft.
- **Stopping.** A paused brainstorm waits as long as needed: come back the next day with
  `compose brainstorm` or `compose brainstorm say "…"`. `compose abort <run>` ends it; the
  draft stays on the clarity branch and the next brainstorm continues from it.
- **A failed turn** (the engine failed, the server stopped) is rerun with the same message
  and the last good session when the brainstorm is resumed. `compose brainstorm`,
  `compose brainstorm say` and the API's `POST /repos/{repo}/brainstorm` and
  `…/brainstorm/messages` resume a failed brainstorm by themselves; a message sent then is the
  turn after the rerun one. Sources given to `compose brainstorm` when it continues a paused or
  failed brainstorm are ignored, with a warning: the run keeps the sources it started with.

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
| `chat` (default) | prints each reply (`agent>`) and reads your next message at `you>`, one turn per message. Empty input or Ctrl-D leaves the run paused; `/abort` aborts it. Needs a terminal unless `-d`, which returns once the reply is in: answer with `compose brainstorm say "…"` |
| `interactive` | starts Claude Code (or Copilot, when `defaults.engine` is `copilot`) in the clarity worktree with `/clarity-brainstorm <sources>`, attached to your terminal, with no per-turn tracking. When the session ends, compose runs the built-in `brainstorm-check` workflow as a tracked run: it checks the summary, records the approval when it is clean, and commits. A summary with problems, or one not approved, is kept as a draft (exit 1) |

`compose brainstorm` continues the repo's paused or failed brainstorm rather than starting
another. A run left waiting for a message exits 0, like a completed one; `--json` gives
`{run_id, turn, reply, status}`. On the CLI, `by` is the repo's git user name (else the OS
user).

`compose brainstorm status` (and `GET /repos/{repo}/brainstorm`) shows the summary (whether it
exists, `draft` or `approved`, its revision, who approved it and when, whether compose
`recorded` the approval, whether a revision is in progress, and how many items of each kind),
the brainstorm in progress and its turn, and `accounted`: whether clarity's coverage record
accounts for the approved revision. `compose clarity status` has the same as its
`brainstorm` key, and one line:

```text
Brainstorm: none
Brainstorm: in progress (run run_…, turn 3)
Brainstorm: draft, not approved (finish it with compose brainstorm)
Brainstorm: approved revision 2, not yet accounted for by clarity
Brainstorm: approved revision 2, accounted for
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
## Open for clarity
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
  a first brainstorm clears an `approved_by`/`approved_at` pair compose didn't record.
- **An approval counts only when compose recorded it**: `status: approved` with `approved_by`
  and `approved_at` set. A file the skill marked approved that compose never recorded (a
  conversation stopped right after approval, or a summary approved by hand outside compose)
  is treated as a draft.
- **Items** are goals (`G-`), non-goals (`N-`), anti-goals (`A-`), constraints (`C-`),
  decisions (`D-`) and open points left for clarity (`O-`), plus a number, written exactly
  `- **G-1** The text.`: a `-` bullet, the ID alone in bold, then the text. compose reads only
  that shape. The check reports a duplicate ID, an unknown prefix, and near misses that look
  meant as items: a malformed ID (`**G1**`), punctuation inside the bold (`**G-1:**`), or
  another list marker (`* **G-1**`, `1. **G-1**`).
- **IDs are never renumbered, reused or deleted.** A dropped item keeps its line, marked
  `(withdrawn: <reason>)`; clarity doesn't account for withdrawn items. A new item takes the
  next free number.
- **It is part of the clarity fingerprint**, so editing an approved summary after a PASS makes
  the verdict not current. It isn't published to `.compose/memory/`: feature work reads the
  clarity documents, which carry the substance.

### Going back

Run `compose brainstorm` again on a repo whose summary is approved and recorded, even after
clarity passed, and it revises the summary:

- The revision is worked on in `.clarity/design-summary.next.md`, a copy of the approved file
  set to `draft`. The approved `design-summary.md` stays untouched while the conversation
  goes on. The conversation starts by playing back what the summary holds and asking what is
  changing.
- `design-summary.next.md` is **excluded from the fingerprint**, so an unfinished revision
  doesn't invalidate a PASS. Clarity never reads it.
- On approval, compose checks that every ID of the approved revision is still there (withdrawn
  is fine, deleted is not), moves the file over `design-summary.md` and sets `revision` to the
  previous one plus 1. The fingerprint changes, the verdict is no longer current, and the
  coverage record's `design.revision` no longer matches, so the next clarity run must account
  for the new and changed items.
- An abandoned revision (`compose abort <run>`) leaves the approved file as it was; the next
  brainstorm continues from `design-summary.next.md`.

### The foundation lock

Brainstorm and clarity both write the clarity branch, so a repo has one active **foundation
run** at a time: a brainstorm or a clarity run that is running or paused, or a brainstorm that
failed (until it is resumed or aborted). Starting a brainstorm, a clarity run or a validation
while another holds the lock is refused (exit 1, or 409 over the API) with the fix:

```text
Repo shop already has an active foundation run (run_…, clarity); answer it, or compose abort run_…
Brainstorm run_… stopped with an error; continue it with compose brainstorm, or compose abort run_…
```

### How clarity uses the summary

- **As the first source.** When the clarity worktree has a recorded `design-summary.md`,
  `compose clarity` passes it to `/clarity` before the sources you give, without being told
  to. A draft summary (a brainstorm that never finished) is left out, with a warning: "An
  unapproved design summary from an unfinished brainstorm is not used; finish it with compose
  brainstorm or remove it".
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

With a recorded summary, `/clarity` writes a `design:` section in `.clarity/coverage.yml`, in
`draft`, `apply` and interactive mode, with one entry per item that isn't withdrawn:

```yaml
design:
  revision: 1                  # the summary revision this accounts for
  items:
    - id: G-1
      covered_by: ["goal/requirements.md#performance"]   # a manifest area
    - id: D-1
      covered_by: ["decisions/ADR-001-packaging.md"]     # a document under .clarity/
    - id: O-1
      questions: ["Q-014"]     # raised, not yet settled
    - id: N-1
      not_applicable: "a non-goal; recorded in goal/problem.md#scope"   # reason required
```

- **`covered_by`** names areas or documents. A target with `#` must be an area ID of the
  effective manifest (the shipped one with `.clarity/config.yml` applied); one without must
  be a document that exists under `.clarity/`. compose's own bookkeeping never counts: `design-summary.md`,
  `design-summary.next.md`, `coverage.yml`, `questions.yml` and `verdict.yml`.
- **A design problem** (compose code, no model judgement) is: an item with no entry; an entry
  with none of `covered_by`, `questions` and `not_applicable`; an entry with only `questions`
  (raised, not yet covered); a `covered_by` target or a question that doesn't exist; or a
  `design.revision` that isn't the summary's (a problem of the record as a whole).
- **The verdict.** `record-verdict`, in both the `clarity` and `clarity-validate` workflows,
  records FAIL while there is any design problem, even when `/clarity-validate` said PASS.
  `incomplete` is the model's count plus the number of items with a problem (the record's own
  problems count as one, under the id `-`), and `verdict.yml` lists them as
  `design_problems: [{id, problem}]`.
- **Not the drafting.** The checks after `draft` and `apply` report design problems with the
  other coverage findings and keep going, so a mixed run still asks the questions `O-` items
  need. `compose clarity check` reports them (`design: G-1: no entry in coverage.yml design`)
  and exits 1.
- **A repo without a recorded summary sees no change**: the same checks, verdict, messages
  and API shapes as before, apart from the `brainstorm` status key.

### Brainstorm, then clarity, with your standards

Run the brainstorm first, then clarity. Clarity reads the approved summary without being
asked, so you only pass the standards you want applied:

```bash
compose brainstorm                                    # approve .clarity/design-summary.md
compose clarity docs/standards/ https://example.com/our-api-guidelines
```

- **The summary comes first.** An approved, recorded summary is read before any other source.
  A summary from an unfinished brainstorm is left out.
- **Your standards are sources.** Documents, folders and URLs passed to `compose clarity` are
  read like any other source. Put team conventions, security rules and test policy there.
- **Best practice fills gaps.** Where the sources are silent, clarity draws on established
  practice. Those items are marked as inferred and listed for review; they are not treated as
  your rules until you confirm them.
- **Conflicts are asked, not chosen.** When a standard contradicts an approved summary item,
  clarity asks you. Items the summary settles are not asked about again.
- **Required documents.** `.clarity/config.yml` decides which documents are required (see
  [Project config](#project-config)), for example to require the security standards or the
  test strategy.

## compose clarity

```bash
compose clarity [SOURCES...] [--mode mixed|auto|interactive] [-d] [--json]
```

Sources are paths or URLs (documents, folders, issues), passed to `/clarity` as given. A
clarity run is a run like any other: it shows in `compose status`, `compose trace` and
`compose cost`, and through the [HTTP API](api.md). There is one active foundation run per
repo, a clarity run or a brainstorm, paused ones included (and a failed brainstorm): starting
another is refused until you answer it, or `compose abort <run>` (see
[The foundation lock](#the-foundation-lock)). With a recorded design summary, it is read
first. Every clarity command takes `--repo`; the [CLI reference](cli.md#clarity-and-build)
lists all options.

### Modes

| Mode | What happens | People |
|---|---|---|
| `mixed` (default) | drafts everything unattended, then asks only what is still open, in rounds, most important first, and applies the answers | answer the questions |
| `auto` | drafts everything from the sources and asks nothing. The verdict is always FAIL; its questions stay in the questions file for a later mixed run or `compose clarity answer` | none |
| `interactive` | starts Claude Code (or Copilot, when `defaults.engine` is `copilot`) in the clarity worktree with `/clarity <sources> interactive`, attached to your terminal (the stage-by-stage conversation). When the session ends, compose runs `clarity-validate` as a tracked run | the whole conversation |

`interactive` needs a terminal and can't be detached; the API offers `mixed` and `auto` only.

In every mode the skills ask a person only what a person must answer: intent and priorities,
facts only you hold (real users, numbers, deadlines, owners), trade-offs that are yours to own,
conflicts the sources can't settle, and confirmations or approvals. Whatever they can work out
from the sources, the code, the other documents or established practice, they write down
themselves, marked as inferred, and list in the review question so you can correct it.

### How mixed works

A `mixed` run is the built-in `clarity` workflow:

1. **draft** (`/clarity <sources> draft`): reads every source and the code once, proposes the
   setup (`.clarity/config.yml`: which documents are mandatory, which don't apply, who
   approves), scaffolds and drafts every document, rates every area of every document, and
   writes questions for the areas only a person can settle (see
   [Areas and the coverage record](#areas-and-the-coverage-record)). Only **mandatory**
   documents raise questions. compose then checks the record and the questions, and reports
   what it finds in the run summary without failing the run.
2. **Rounds**, at most 4: the `questions` step asks the pending questions, then **apply**
   (`/clarity apply`) applies the answers and raises the next ones. The loop repeats while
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
   stamped with the clarity fingerprint (see [The published memory](#the-published-memory)).
   No model is involved.
4. **validate** (`/clarity-validate`); compose records the verdict, commits, and on PASS merges
   (see [The clarity branch](#the-clarity-branch)).

On a terminal in the foreground, compose asks each question there: it shows the question,
its details as bullets, the numbered options and the recommendation. You answer with a
number, your own words (any question but an approval), or Enter for the recommendation.
compose sends a desktop notification when it starts asking. Otherwise (`-d`, `--no-interactive`,
the API) the run **pauses** at the questions step until they're answered.

Approvals never hold a run. A run doesn't wait for an absent approver: when only approvals are
pending, the loop ends, and the run validates (FAIL, unapproved) and commits. The approver
answers later with `compose clarity answer`, and the next `compose clarity` applies the
approval and validates again.

### The questions file

`.clarity/questions.yml`, in the clarity worktree, is how the unattended phases talk to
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

In `draft` and `apply`, `/clarity` rates every area and writes the result to
`.clarity/coverage.yml`:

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
  the clarity branch, never validated, not published to `.compose/memory/` and not part of
  the fingerprint. `interactive` mode doesn't use it.

To change what is asked in a project, set the rule in `.clarity/config.yml`:

```yaml
areas:
  goal/requirements.md#performance: {ask: person}    # always ask for the target
  data/data-model.md#retention: {ask: default}       # don't ask
```

A custom document may declare its own `areas`; without them, each of its required sections
is one `default` area.

`compose clarity check` checks the record and the pending questions against these rules, with
no model call: every area is rated, a `settled` or `inferred` area says where it comes from,
every gap and conflict question names an area that needs a person, an area has one pending
question, the cap holds, and every document has its hash. `/clarity` runs it before it
finishes and fixes what it reports. compose runs the same check after `draft` and after each
`apply`; problems are listed in the run summary ("Question checks: 2 problems") and never
fail the run. `compose clarity status` shows the areas by rating.

### Answering

Answers are repo-level: they're written into the questions file whether or not a run is
waiting. When a clarity run is paused on questions and nothing it asked is pending any more
(approvals aside), recording the answer resumes it. Otherwise the next `compose clarity` run
applies the answers.

- **CLI:**

  ```bash
  compose clarity questions                       # id, kind, document, options, recommendation
  compose clarity answer Q-007 "3 roles (PRD)"    # --by defaults to your git user name
  compose clarity answer Q-012 approve --by "Ana Silva"
  ```

  `--no-resume` records without resuming; `-d` resumes in the background.
- **API:** `GET /repos/{repo}/clarity/questions`, then
  `POST /repos/{repo}/clarity/answers` with `{"answers": {"Q-007": "3 roles (PRD)"}, "by":
  "Rui"}`. A paused run also lists what it waits for under `waiting.questions` in
  `GET /runs/{run}`. See [api.md](api.md).
- **Claude Code:** `/clarity` (or `/clarity mixed`) in your own checkout drafts, asks the
  pending questions in the conversation, records the answers in the file, and applies them,
  until nothing is pending.

### The clarity branch

Clarity runs work in a dedicated worktree, `~/.compose/worktrees/<repo>/clarity`, on a branch
named `clarity` (config `clarity.branch` in `~/.compose/config.yml`), created from the default
branch the first time.

- **Before a run**, compose merges the default branch into `clarity`. A conflict refuses the
  run, naming the files, and leaves the branch untouched.
- **Commits.** Whenever a clarity or clarity-validate run pauses, completes, fails or is
  aborted after changing `.clarity/` or `.compose/memory/`, compose commits those paths only, on
  the clarity branch, as `clarity: <mode> run <run id>`. It never commits anything else.
- **Auto-merge on PASS.** When a run records PASS, compose fast-forwards the local default
  branch to `clarity`. If the default branch moved during the run, it's merged into `clarity`
  first; a conflict, or a PASS that no longer holds on the merged content, merges nothing.
  When the default branch is checked out (usually your own checkout), compose fast-forwards it
  there, but only if that checkout has no uncommitted changes under `.clarity/` or
  `.compose/memory/`. Otherwise the run reports **PASS — merge pending** with the reason.
- **`compose clarity merge`** (`POST /repos/{repo}/clarity/merge`) retries the merge with the
  same rules, once you've cleaned up. It exits 1 (409) while the merge is still pending.
- **No push.** Push the default branch yourself when ready.

Builds branch from the default branch, so they only ever see a foundation that passed.

### Verdict and fingerprint

- The **clarity fingerprint** is a hash over the files under `.clarity/`, leaving out
  `verdict.yml`, `questions.yml`, `coverage.yml`, `design-summary.next.md` (a revision of the
  design summary in progress), `failures/brainstorm/` and `prototypes/`. It's the same for
  a branch and a worktree with the same content.
- After `/clarity-validate`, compose reads its last line (`CLARITY: PASS` or
  `CLARITY: FAIL (<n> incomplete)`; anything else counts as FAIL) and records
  `.clarity/verdict.yml`: `{result, incomplete, fingerprint, run_id, at}`. A verdict is
  **current** while its fingerprint matches the documents. With a recorded design summary,
  any design problem turns it into FAIL and adds `design_problems` (see
  [The `design:` coverage section and the verdict](#the-design-coverage-section-and-the-verdict)).
- `compose clarity validate` (`POST /repos/{repo}/clarity/validate`) runs `/clarity-validate`
  as a tracked run, records the verdict and, on PASS, publishes the memory files, commits
  and merges. It exits 1 on FAIL.
- `compose clarity status` shows all of it without a model call: each document's status, the
  verdict and whether it's current, the pending questions, whether the constitution is
  current, the active run, and whether `compose build` would start.

### The published memory

`.clarity/` is where the foundation is drafted and approved. Feature work never reads it.
After a clarity run, compose publishes the foundation to `.compose/memory/`, and that folder
is the only place the `compose-*` skills read:

- **One file per document**, at the same path (`.compose/memory/goal/requirements.md`). The
  front matter is omitted and the document body is published unchanged; compose does not add
  a generated-source comment. Documents marked n/a aren't published, and only accepted ADRs are.
- **`feature-ideas.md`**, from the `## Feature ideas` section of the clarity notes.
- **A published API spec**, when `contracts/api.md` names one that lives under `.clarity/`.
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
`.clarity/config.yml`:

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
files. The folder is generated, so don't edit it: change the clarity documents and run
`compose clarity validate`. compose removes the files it published earlier and no longer
produces, and leaves alone anything else you keep in the folder.

**Upgrading.** A repo whose constitution was written by an earlier compose (its first line
is `<!-- generated-from-clarity: … -->`) has no memory files. `compose build` refuses there
with "The constitution is out of date with clarity"; one `compose clarity validate` run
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
from, not your checkout. A repo has **started clarity** when its default branch has
`.clarity/`, or a `clarity` branch exists.

| Situation | Result |
|---|---|
| Clarity not started | Starts, with a warning: building on a guessed constitution. Run `compose clarity` for a confirmed foundation |
| Started, `.clarity/` not on the default branch | Refuses: clarity is in progress on branch `clarity`. Fix: `compose clarity`; or, when the branch has a current PASS that wasn't merged, `compose clarity merge` |
| No verdict, FAIL, or a verdict for other content than the default branch's | Refuses: the foundation doesn't pass (or changed since it was validated). Fix: `compose clarity validate` |
| The constitution's stamp isn't the default branch's fingerprint | Refuses: the constitution is out of date with clarity. Fix: `compose clarity validate` |
| All current and PASS | Starts |

`--auto-approve` (`-y`) approves gates and hook confirmations automatically, so a build can
run unattended (also with `-d`). It takes `approve`, or `install` at the skills gate (the first
option that isn't `reject`), and prints a `✓ auto-approved` line for each. A gate with no
`reject` option still waits, and clarity questions still wait for their approver.

A refusal happens before any run exists: exit 1 on the CLI, 409 from the API with
`problems: [{message, fix}]`. When the local default branch is behind its upstream (as far as
git already knows), the message says to pull first: clarity merged on the remote reaches
builds only after a pull. Warnings go to stderr on the CLI, and under `warnings` in JSON and
API responses.

**Without clarity**, builds work as before: the warning says the foundation is a guessed
constitution, and if the default branch has none, the workflow's constitution step creates one
unattended.

## The clarity skills by hand

```text
/clarity                                  # mixed: draft, ask what's open here, apply
/clarity docs/prd.md docs/rfc.md          # or from documents you already have
/clarity https://github.com/org/repo/issues/12 mandatory: PRD, API, setup guide only
/clarity docs/ interactive                # the stage-by-stage conversation
/clarity docs/ auto                       # draft everything unattended, confirm later
/clarity-validate                         # check; last line is CLARITY: PASS or FAIL
/clarity-approve product/prd.md           # an approver signs off
```

`/clarity` is the only command you need. It calls the other skills itself, in order. You can
also run any of them on its own to rework one document. Run by hand in your own checkout,
nothing is tracked or committed: you commit yourself, and the [pre-run check](#compose-build)
then reads what you merged into the default branch.

## The flow

This is the whole process, as `/clarity interactive` walks through it with you. `draft` and
`apply` run the same steps unattended, raising questions instead of asking them.

| Step | What happens |
|---|---|
| 0. Assess | Reads `.clarity/` and works out where things stand. Resumes at the first unfinished step. |
| 1. Inputs | Reads every supplied document, folder or URL, and scans the code, **once**. Writes an inputs summary (what each source informs, and any conflicts) to `.clarity/notes.md`. |
| 2. Configure | `clarity-configure` agrees with you which documents are mandatory, which don't apply and why, any custom documents, and who approves what. The result is `.clarity/config.yml`. |
| 3. Scaffold | Creates only the documents this project needs, from the templates. Documents you removed from the mandatory set are not created. |
| 4. Infer | Drafts every document your inputs inform. Existing OpenAPI/GraphQL files and database schemas are reused, not retyped. Gaps and conflicts are left as notes to ask about. |
| 5. Stages | goal → solution → failures → architecture + ADRs → product → technical → summaries. Each stage runs its skills, which ask only about gaps, and then you confirm the whole stage at once. |
| 6. Recheck | One pass over documents that went stale or were edited, to re-confirm or revise them. |
| 7. Approve | Sign-offs, always last. Only the approver in the conversation can approve, for their own name. |
| 8. Validate | `clarity-validate` prints the report and `CLARITY: PASS` or `CLARITY: FAIL (n incomplete)`. |

Everything is saved as it goes. If you stop at any point, the next `/clarity` picks up where
you left off. New material on a re-run updates drafts freely. For confirmed documents,
`/clarity` shows what would change and asks first.

`auto` runs steps 0–4 and the drafting part of step 5 without questions. It never marks
anything complete or N/A, and never approves, so its report always fails. The report lists
what needs a person.

## The documents

| Document | Skill | Notes |
|---|---|---|
| `goal/problem.md` | clarity-problem | Can't be N/A or removed |
| `goal/stakeholders.md` | clarity-problem | |
| `goal/requirements.md` | clarity-problem | Non-functional requirements `NFR-###`, constraints `CON-###`, standards `STD-###`. No functional requirements. Can't be N/A or removed |
| `goal/open-questions.md` | clarity-problem | Each question has Status, Strategy, **Blocking** |
| `goal/glossary.md` | clarity-glossary | Optional. The domain terms, one name and one meaning each |
| `solution/solution.md` | clarity-solution | |
| `failures/failures.md` | clarity-failure-brainstorm → -analysis → -management | Six "thinkers" brainstorm in parallel |
| `failures/fmea.md` | clarity-fmea | Optional. An FMEA worksheet built from the failure documents: function, failure mode, effect, cause, current controls, severity and recommended action per row. Add it with `mandatory.add` |
| `solution/architecture.md` | clarity-architecture | System architecture document, with a mermaid threat model |
| `decisions/index.md` + `ADR-NNN-*.md` | clarity-decision | One file per decision |
| `product/prd.md` | clarity-prd | Product brief: users, goals `G-###`, scope boundaries, product principles. No features |
| `product/ux-standards.md` | clarity-ux-standards | Navigation, interaction patterns, accessibility, design system, state conventions. No screens |
| `product/ai-behaviour.md` | clarity-ai-behaviour | Optional. Where the application itself calls a model, how output is evaluated, limits and fallbacks |
| `contracts/api.md` | clarity-api-contracts | API conventions. An optional `spec:` names a published OpenAPI/GraphQL contract the app must keep |
| `contracts/integrations.md` | clarity-integrations | Optional. The external systems the application calls, their limits and failure handling |
| `data/data-model.md` | clarity-data-model | Core entities (`erDiagram`) and data rules. No feature tables |
| `ops/setup-guide.md` | clarity-setup-guide | Never contains secret values |
| `engineering/conventions.md` | clarity-conventions | Repository layout, patterns to follow (each with a real file) and to avoid, naming and style |
| `quality/test-strategy.md` | clarity-test-strategy | Test levels, what each change must include, test data, quality gates, definition of done |
| `engineering/security-standards.md` | clarity-security-standards | Optional. Secure coding rules, access rules, dependency and licence policy, security testing |
| `ops/delivery.md` | clarity-delivery | Optional. Branching, release, rollback, observability, alerts and runbook |
| `engineering/agent-guardrails.md` | clarity-guardrails | What an AI agent may do alone, what needs a person, protected paths, limits and review |
| `solution/solution-summary.md` | clarity-architecture | |
| `summary.md` | clarity-message | |

Blocking open questions are investigated with `clarity-discovery-prototype` (in
`.clarity/prototypes/`, disposable), `clarity-discovery-research` or `clarity-problem`,
depending on their strategy. `notes.md`, `observations.md` and `goal/resolved-questions.md` are
kept alongside but not validated.

The templates live outside the skills, in `.compose/templates/clarity/`, next to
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
| `approvals` | `{by, at, hash}` entries, written only by `clarity-approve` |

A fingerprint is the git blob hash of the text after the front matter:

```bash
awk 'n>=2; /^---$/ && n<2 {n++}' .clarity/product/prd.md | git hash-object --stdin
```

Because only the body is hashed, confirming or approving a document never changes its
fingerprint. Nothing needs committing for the checks to work.

## Project config

`.clarity/config.yml` belongs to the project: commit it, and installs never touch it.
`clarity-configure` writes it, and every key is optional:

```yaml
setup: dynamic                   # or static; see below
mandatory:
  add: [ops/runbook.md]
  remove: [product/ux-standards.md]
not_applicable:
  data/data-model.md: "Stateless service, no persistence"
documents:                       # project-specific documents
  ops/runbook.md:
    template: .clarity/templates/runbook.md
    required_sections: [Alerts, Rollback]
    depends_on: [solution/architecture.md]
    produced_by: clarity         # /clarity drafts it itself
    walk_after: ops/setup-guide.md
approvals:
  product/prd.md: [Ana Silva]
  decisions/*: [Rui Costa]       # every ADR
areas:                           # change which points /clarity asks a person about
  goal/requirements.md#performance: {ask: person}
stale_fails: false
```

### Optional documents

Six shipped documents are left out unless the config adds them under `mandatory.add`:
`failures/fmea.md`, `goal/glossary.md`, `product/ai-behaviour.md`,
`contracts/integrations.md`, `engineering/security-standards.md` and `ops/delivery.md`.
`clarity-configure` proposes each one when the material calls for it.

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

`clarity-fmea` builds it from the analysed failure modes and their management plans, one
row per failure mode and cause (`FM-001`, …), each linking its failure document. It adds
nothing the failure documents don't say; when they change, the worksheet is regenerated.
Scores are off by default, because the failure skills don't rank by severity times
likelihood. With `scores: true`, each row is scored 1–10 for severity, occurrence and
detection, and a person confirms the occurrence and detection scores.

### Setup mode

`setup` says how the list of required documents is decided:

- `dynamic` (the default, also with no file): `/clarity` asks a person first. The setup
  question lists every document, included or left out, and the person confirms or changes
  the list. A brief that names the documents only shapes the proposal; it never counts as
  the answer. The agreed list is written to the file, so later runs ask again only when
  compose ships a new document.
- `static`: `/clarity` asks nothing about the setup and follows the file as written. Use it
  when the list is decided up front, or in a pipeline with nobody to answer.

The file starts as a commented starter with an example for every key, including the full
list of shipped documents; `clarity-configure` keeps those comments when it edits the file.

## Validation

`/clarity-validate` reads only. For each mandatory document it reports the first state that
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

The last line is always `CLARITY: PASS` or `CLARITY: FAIL (<n> incomplete)`, so you can gate
on it:

```bash
claude -p "/clarity-validate" | tail -n 1 | grep -qx 'CLARITY: PASS'
```

The checks are applied by the model following the skill's rules, consistently but not byte
for byte, so treat this as a review gate rather than a compiler.

## Approvals

Approvals are a recorded sign-off. They're an honor system, not proof of identity. List
approvers per document under `approvals` in the config. `clarity-approve` asks who is
approving, checks the name against the list, requires an explicit "I approve …", and records
the name, the date and the document's current fingerprint. Any later edit voids that approval.
Drafts, edited documents and stale documents can't be approved.

## How compose uses clarity

When a repo has a clarity foundation, the compose skills follow its published memory. They
read the index, and the shared guide `.compose/templates/compose/clarity.md` says how:

| compose step | Takes from the memory files |
|---|---|
| `/compose-constitution` | Nothing: the constitution is the generated index, and the skill leaves it alone. |
| `/compose-specify`, `/compose-clarify` | Actors, goals and scope boundaries. The spec's `Serves:` line cites goals and rules, and it doesn't ask what clarity answers. Its own `FR-###` are per feature. |
| `/compose-plan` | Stack and components from the architecture and accepted ADRs, which aren't researched again. Contracts, data and screens follow the conventions. A **Clarity check** table sits next to the constitution check. |
| `/compose-tasks` | Tasks for failure mitigations touching the feature, tests the standards require, and setup steps. |
| `/compose-implement`, `/compose-converge`, `/compose-bug-fix` | The binding rules (requirements, constraints, standards, accepted ADRs) the code must keep. |
| `/compose-analyze` | Reads every file. Flags breaking a binding rule or accepted ADR as critical. |

`complete` documents and `accepted` ADRs are binding, drafts are hints, and `n/a` documents are
skipped. compose never edits `.clarity/`. A conflict is raised (or, in a headless run, recorded
as `Clarity conflict:`), and a new application-wide decision is proposed for
`/clarity-decision`.
