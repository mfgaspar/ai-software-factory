# Clarity: a stable set of questions

Date: 2026-11-25. Status: approved 2026-11-25.

## Intent

Two clarity runs over the same project raise noticeably different questions. The person
answering can't tell whether a question that appeared once and not again was important, and
can't trust that a run asked what matters.

The goal is a **stable core**: the important questions show up on every run over the same
material. Wording, and minor points, may differ. Identical output is not required.

The fix is taken from clarification skills that are widely adopted, not invented here (see
**Prior art**).

## Why it varies today

- `clarity/SKILL.md` leaves "ask or infer" to judgement ("ask a person only what needs a
  person"). There is no fixed list of points to check, so each run draws the line elsewhere.
- Nothing records what a run judged clear or inferred. `questions.yml` holds only the
  questions raised, so the next run judges everything again.
- Questions are built from the gaps each document skill returns. A different draft gives
  different gaps.
- Nothing bounds or orders the gap questions.

## Goals

- Which points get a question is decided by rules written in the manifest, the same on every
  run, and not by each run's judgement.
- Every run records, for every point, whether it was settled, inferred or needs a person, and
  the next run starts from that record.
- compose checks the record and the questions against it, so a run cannot skip the scan
  unnoticed.
- Points that are not asked are visible as assumptions the person can correct in the review.

## Non-goals

- Identical questions, wording or counts between runs.
- Changing `interactive` mode. It stays an open conversation. (My call, following the
  surveyed skills, which use checklists for unattended passes only.)
- An independent filter step with a fresh reader (approach B below). Held back until this
  change has been tried.
- Changing what `clarity-validate` checks or how PASS/FAIL is decided.
- Changing `compose-clarify` (feature-level), which already scans fixed areas.

## Anti-goals

- More questions than today. The change must not turn the area list into a questionnaire.
- A run that fails, after an expensive draft, only because the record is malformed.
- Documents that hide a guess: anything inferred stays marked and listed for review.

## Constraints

- Skills are prompts run by Claude Code or Copilot; a skill cannot be made deterministic.
  Only the rules it follows and the checks after it can be.
- `draft` is compose's most expensive step. No added model step.
- Existing projects have `.clarity/` folders with no coverage record and questions with no
  area. They must keep working.
- The shipped manifest is the source of truth and is refreshed on install; project changes go
  through `.clarity/config.yml`.
- The asset tests in `tests/unit/test_clarity_assets.py` pin skill and manifest wording; they
  are updated with the change.

## Approaches

**A. Coverage map in the skills.** A fixed list of areas per document in the manifest, a
rating per area written to a coverage file, questions only from areas that need a person,
the rest recorded as assumptions, re-runs read the record. Prompt, manifest and template
changes only. The rating is still made by the model, but over a fixed list and with a rule
per area. No added run cost.

**B. A, plus an independent filter step.** A fresh reader sees only the drafts and the
candidate questions and sorts them into answered, minor and needs-a-person. The most stable,
but adds a model step and cost to the largest run.

**C. A, plus checks in compose's code.** Each question names its area; compose checks that
every area is rated, every gap question points at an area that needs a person, one question
per area, and the cap holds. Guarantees the shape, not the judgement. Needs Python and tests.

**Chosen: A with C's checks** (picked by Miguel). The fixed area list is what the survey
credits with most of the stability, and the checks stop a run from skipping it. B is the
only option that raises run cost, so it waits.

## Prior art

Surveyed 2026-11-25, sources with wide adoption only. What this design takes from each:

| Source | Mechanism taken |
|---|---|
| GitHub's spec-driven development toolkit (`clarify`, `specify`) | fixed categories rated before any question; cap with a ranking rule; a short list of topics that are defaulted, not asked; guesses recorded as assumptions; a coverage table in the report |
| BMAD-METHOD `bmad-facilitate`, headless mode | the template's own sections as the checklist; every section ends "settled", none dropped silently; unattended runs turn blanks into logged assumptions and open questions |
| get-shit-done `discuss-phase` | prior decisions loaded before analysis and marked pre-answered; one pass only, with the warning that re-reading your own output manufactures gaps |
| superpowers `brainstorming` | choices the model made are recorded as its own call, never as agreed |
| OpenSpec | structure enforced by a CLI validator, outside the model |

Clarity's upstream, microsoft/clarity-agent, has no area list, cap or ranking; the current
prose-only guidance comes from it.

## The design

Everything below is my proposal unless it says Miguel decided it.

### 1. Areas in the manifest

Each document in `manifest.yml` gets an `areas` list. An area is one point the foundation
must settle. Each has:

- `id`: unique within the document, kebab-case. The full id is `<document path>#<id>`, for
  example `goal/requirements.md#stack`.
- `what`: one line saying what must be settled.
- `ask`: the rule that decides whether a missing answer becomes a question.
  - `person`: only a person can supply it. Settled when a source, the code or an earlier
    answer states it; otherwise it needs a person.
  - `default`: a builder can settle it. Settled when stated; otherwise inferred from the
    code, the other documents or established practice, and never asked. It becomes a
    `conflict` question only when two sources, or a source and the code, contradict each
    other. When nothing states it and nothing in the project supports an inference, the
    document says so in plain words ("No availability target is set.") and adds the
    practice a builder should follow if one applies. No number, tool or rule is invented.
    The entry is `inferred` with basis "nothing stated".
- `multiple: true` (two areas only, see section 4): the area holds several items, each with
  its own question.

The `ask` rule is what moves the ask-or-infer line out of each run's judgement and into
data. The `default` areas are the never-ask list.

A document with no `areas` (a custom document, unless the config declares them) gets one
`default` area per required section, with the id made from the section heading.

Manifest order is the priority order: areas are ranked by the document's place in
`walk_order`, then by their place in the document's list.

Proposed areas (the builder may adjust wording, and may add or drop an area where a
template's sections demand it; the `ask` rules marked `person` are the ones to keep):

| Document | Areas (`person` in bold) |
|---|---|
| goal/problem.md | **problem**, why-it-matters, **scope**, **success-criteria** |
| goal/stakeholders.md | **primary-users**, others-affected, misuse |
| goal/requirements.md | **stack**, **data-protection**, **compliance**, **testing**, performance, availability, accessibility, coding-standards |
| goal/open-questions.md | **blocking-unknowns** (multiple, see section 4) |
| solution/solution.md | **approach**, alternatives, risks |
| failures/failures.md | failure-modes, management-plans |
| failures/fmea.md | scope, worksheet |
| solution/architecture.md | components, data-flows, **deployment-target**, cross-cutting, threat-model |
| decisions/index.md | **decisions** (multiple, see section 4) |
| product/prd.md | personas, **goals-and-metrics**, **scope-boundaries**, principles |
| product/ux-standards.md | surfaces, interaction, accessibility-localization, **design-system**, states |
| contracts/api.md | **authentication**, conventions, errors, **versioning** |
| data/data-model.md | entities, data-rules, migrations, **retention** |
| ops/setup-guide.md | prerequisites, environments, local-setup, configuration, secrets, troubleshooting |
| solution/solution-summary.md, summary.md | summary |

That is 16 single `person` areas out of about 55, plus the two `multiple` areas, which
bounds the gap questions a first run can raise. On a project with code or a brief, several
of the 16 are stated (the stack by the build files, testing by the test suite), so the
usual count is well under the cap.

`.clarity/config.yml` may change an area's rule for a project:

```yaml
areas:
  goal/requirements.md#performance: {ask: person}
  data/data-model.md#retention: {ask: default}
```

and may declare `areas` on a custom document under `documents`.

### 2. The coverage file

`.clarity/coverage.yml` is a new companion: scaffolded from a template, committed with the
other documents, never validated for PASS/FAIL, not published to `.compose/memory/`, and
left out of the clarity fingerprint (like `questions.yml`), so writing it never makes a
recorded verdict stale.

```yaml
areas:
  - area: "goal/requirements.md#stack"
    status: settled            # settled | inferred | needs-person | not-applicable
    basis: "pyproject.toml: Python 3.12, FastAPI, SQLAlchemy"
    questions: []              # the Q-### ids raised for it, when status is needs-person
    round: 1                   # the round that last changed this entry
documents:                     # body hash of each document when the run ended
  goal/requirements.md: "3b18e5…"
```

- One entry for every area of every document in the effective manifest, in manifest order.
- `settled`: stated by a source, the code or an answer. `basis` names where.
- `inferred`: worked out, not stated. `basis` names what it was worked out from. The
  document marks the rule as inferred, as today.
- `needs-person`: a `person` area nothing states, or a conflict. `basis` says what is
  missing or what conflicts. `questions` names the question (several for a `multiple` area), or is
  empty while the question waits for a later round (see the cap).
- `not-applicable`: the document is N/A or an N/A candidate.

**The record is sticky.** A run reads the file first and keeps every entry as it is, except
where one of three things happened, each detected mechanically:

- **New material.** This run's inputs summary (`## Inputs <date>` in `notes.md`) lists a
  source that informs the area's document. Only that document's areas are rated again.
- **An answer.** `apply` applied a question that names the area.
- **A person's edit.** The document's body hash, computed with the manifest's
  `hash_command`, differs from the one under `documents` in `coverage.yml`. The run writes
  those hashes as its last step, after all its own edits, so its own drafting never counts
  as an edit.

A changed entry gets the new `round`. An unchanged `settled` or `inferred` area is not
judged again, and its text in the document is kept: when `draft` re-invokes a document
skill for a document that is still `draft`, it passes that document's coverage entries, and
the skill leaves the settled and inferred areas as they are and works only on the rest.
This is what stops a second run from reopening what the first one settled.

### 3. How `draft` and `apply` raise gap and conflict questions

Replaces the first bullet of `draft` step 4 ("fill every gap you can answer yourself…")
and is referenced from `apply`.

1. Draft the documents with the document skills, as today. Each skill's **Unattended** rules
   change in one way: it returns its gaps keyed by area id, one per area at most, and returns
   nothing for an area it could fill.
2. Rate every area of the effective manifest by its `ask` rule and write `coverage.yml`
   (sticky, as above). This is one pass. Do not re-read the result to look for more gaps.
3. Raise one `gap` question for each `needs-person` area, and one `conflict` question for
   each conflict, with the area's full id in a new `area` field. An area has at most one
   question that is pending or answered-and-not-applied. For conflicts:
   - a conflict that touches several areas (the PRD says three roles, the code has two) is
     one question. Its `area` is the first affected area in manifest order, and every
     affected area's entry is `needs-person` and lists that question;
   - several conflicts in one area are one question, with each conflict as a `details` item;
   - new material that would change a `complete` document (step 3 of `draft` today) sets
     the areas it would change to `needs-person` and raises the conflict question on the
     first of them. The document itself is not changed, as today.
4. **Cap.** At most `question_cap` (manifest, 10) gap and conflict questions are raised per
   round, conflicts first, then by manifest order. Areas over the cap stay `needs-person`
   with no question and are raised in the next round. Setup, review and approval
   questions do not count. The cap rarely bites; it is there so a run with almost no
   sources stays answerable. `auto` has one round only, so its closing report names the
   areas left over, and the next run raises them.
5. Everything rated `inferred` is listed in the review question's `details`, taken from
   `coverage.yml`, so the person sees each assumption once and can correct it. This replaces
   the review's current free listing of "each rule that was inferred".

The existing rule that every required section of a mandatory document still holding a
placeholder raises a question is narrowed: a placeholder may remain only in a `needs-person`
area. A `default` area is always filled.

`apply`, when it applies an answer, sets the area to `settled` with basis
`Q-### (answered_by)`. An answer of "not known" or "leave it out" also settles it.

`mixed` and `auto` inherit all of this through `draft` and `apply`. `interactive` does not
read or write `coverage.yml`.

The section **Ask a person only what needs a person** stays as the explanation of why, and
gains one sentence: in the unattended phases the area's `ask` rule decides, and this section
describes the intent behind those rules.

### 4. Two areas that hold several items

- `goal/open-questions.md#blocking-unknowns`: one gap question per unresolved question with
  `**Blocking:** yes`, as today. To steady which unknowns count as blocking,
  `clarity-problem` gets one rule: an unknown is blocking only when its possible answers
  lead to different approaches in `solution/solution.md`; anything else is non-blocking.
- `decisions/index.md#decisions`: one gap question per ADR that is `proposed` or
  `reconsider`, as today.

Both areas are marked `multiple: true` in the manifest and are exempt from the
one-question-per-area rule. Both have `ask: person`: the area is `needs-person` while any
item is open, and its entry lists every item's question. Their questions carry `area` and the existing `document` path.
They count toward the cap, after conflicts and before other gaps (the order the skill
already uses).

### 5. Checks in compose

A new module `compose/clarity/coverage.py` reads the effective manifest (shipped manifest
plus `.clarity/config.yml`), `coverage.yml` and `questions.yml`, and returns a list of
problems in plain words:

- an area of the effective manifest has no entry, or an entry names an unknown area;
- a status is not one of the four, or a `settled`/`inferred` entry has no `basis`;
- a `default` area is `needs-person` and no pending `conflict` question names it;
- a pending `gap` or `conflict` question has no `area`, names an unknown area, or names an
  area that is not `needs-person`;
- two pending questions name the same `area` and it is not `multiple`;
- more than `question_cap` gap and conflict questions were raised in one round;
- an entry lists a question id that does not exist;
- a document of the effective manifest has no hash under `documents`.

Questions that are answered, obsolete or applied are not checked, so files written before
this change pass. A pending gap or conflict question with no `area` from before this change
is given one by the skill's carry-over step; the check reports it until then.

`Question` in `compose/clarity/questions.py` gains an optional `area: str | None`.

The check is used in two places:

- **By the skill.** A new command, `compose clarity check [--json]`, prints the problems and
  exits non-zero when there are any. Unlike the other `compose clarity` commands it reads
  the `.clarity/` folder of the current directory and needs no registered repository,
  because the skill calls it from wherever it is working: the run's worktree under compose,
  the plain project folder in a `/clarity` session. `draft` and `apply` run it as their last action, fix
  what it reports, and run it again, at most twice. The built-in workflow adds
  `Bash(compose clarity check:*)` to the allowed tools of the `draft` and `apply` steps. When
  the command is not available (a skill run with no compose on the path), the skill applies
  the same rules by reading them from this section of `SKILL.md`.
- **By the workflow.** A new `clarity` step action, `check-questions`, runs after `draft`
  and after each `apply`. It never fails the run. It records the problems in its output
  (`problems`, `count`) and emits them as an event, and the run summary shows a line such as
  "Question checks: 2 problems" with the list. A run that skipped the scan is therefore
  visible, and the documents it produced are still kept. (Anti-goal: no failed run after an
  expensive draft.)

### 6. Reporting

- `draft` and `apply` end with their existing one-line count, plus the coverage counts:
  "Areas: 31 settled, 18 inferred, 4 need a person, 2 not applicable".
- `compose clarity status` shows the same counts when `coverage.yml` exists.

Two runs can then be compared area by area, and "no question" can be told apart from "not
looked at".

### 7. Existing projects

On the first run after the upgrade there is no `coverage.yml`. `draft` scaffolds it and rates
every area from the documents as they stand: an area whose document is `complete` is
`settled` with basis "confirmed document"; the rest are rated by the rules above. Nothing in
a `complete` document is reopened by this.

### 8. Files touched

- `src/compose/assets/templates/clarity/manifest.yml`: `areas` per document, `question_cap`,
  `coverage.yml` under `companions`.
- `src/compose/assets/templates/clarity/coverage.yml`: new template, comment block and
  `areas: []`.
- `src/compose/assets/templates/clarity/config.yml`: the commented `areas` block.
- `src/compose/assets/templates/clarity/questions.yml`: nothing beyond a comment line on
  `area`.
- `src/compose/assets/skills/clarity/SKILL.md`: the questions-file field list (`area`), the
  `draft` and `apply` changes, the review details, the final check.
- The **Unattended** section of each document skill (`clarity-problem`, `clarity-solution`,
  `clarity-architecture`, `clarity-prd`, `clarity-ux-standards`, `clarity-api-contracts`,
  `clarity-data-model`, `clarity-setup-guide`, `clarity-fmea`, `clarity-message`, the three
  failure skills, `clarity-decision`): gaps keyed by area.
- `clarity-configure`: reads and writes the config's `areas`.
- `src/compose/clarity/coverage.py` (new), `questions.py` (`area`), `cli/clarity.py`
  (`check`, counts in `status`), `runner/steps/clarity.py` and `workflows/schema.py`
  (`check-questions`), `workflows/builtins/clarity/workflow.yml` (the step and the allowed
  tool), the run summary.
- `docs/clarity.md`, `docs/cli.md`, `docs/workflow-reference.md`.
- Tests: unit tests for `coverage.py` and the CLI command; asset tests that every document
  has areas with valid `ask` rules, that ids are unique, and that the skills name the
  coverage file and the `area` field.

## Left to the builder

- The exact wording of each area's `what` line, and small adjustments to the area list.
- How the effective manifest is computed in Python (whether an existing helper is reused).
- The layout of the run-summary line and the `status` output.
- The JSON shape of `compose clarity check --json`.
- Whether the Copilot engine needs a different allowed-tool entry for the check command.

## How we will know it worked

Run `compose clarity` in `auto` mode three times on the same sample project from a clean
checkout and compare the pending gap and conflict questions by `area`. Target: the sets of
areas asked differ by at most two between any two runs. Then run `draft` a second time on one of the resulting
`.clarity/` folders with no new material. Target: no new gap or conflict question, and no
`settled` or `inferred` entry changed. Both are manual checks with the live tests' sample
project, not automated tests, because they cost real runs.

## 9. Tightened rules (after the fuller-sample test)

Three Haiku `auto` runs on a snapshot of this repository still differed by 5 to 9 asked
areas. Three judgements caused it, and each now has a written rule:

- **Stated.** Every single `person` area has a `stated` line in the manifest. The area is
  settled only when that test is met.
- **Conflict.** Only a source describing the present state that says the opposite of the
  code, or of another such source. Plans, roadmaps, design notes and changelogs don't
  count. The question goes on the area that covers the disputed fact.
- **Decision.** An ADR is written and asked only for an open fork. A choice the code
  already makes is a rule in the document that owns it and is never asked.
