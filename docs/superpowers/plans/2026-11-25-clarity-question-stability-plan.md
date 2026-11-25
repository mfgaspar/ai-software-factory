# Clarity: a stable set of questions — Implementation Plan

Date: 2026-11-25
Design: [../specs/2026-11-25-clarity-question-stability-design.md](../specs/2026-11-25-clarity-question-stability-design.md)
(approved 2026-11-25)

## How to use this plan

Milestones run in order: M2 needs M1's manifest and module, M3 needs M2's command and step
action, M4 documents them all, M5 is the manual proof. M1–M4 each end green (`uv run pytest`,
`uv run ruff check`, `uv run ruff format --check`, `uv run mypy src`) and are committed on
their own (`M<n>: …`). Nothing in M1–M4 calls a model: the checker is plain Python and the
workflow tests use the fake engine. M5 costs real runs.

## Layout (target)

```text
src/compose/assets/templates/clarity/manifest.yml    # + areas per document, question_cap, coverage.yml companion
src/compose/assets/templates/clarity/coverage.yml    # new: comment block, areas: [], documents: {}
src/compose/assets/templates/clarity/config.yml      # + commented `areas` block; areas in the custom-document example
src/compose/assets/templates/clarity/questions.yml   # + one comment line on `area`
src/compose/clarity/coverage.py                      # new: effective areas, load, check, counts
src/compose/clarity/questions.py                     # Question.area
src/compose/clarity/fingerprint.py                   # coverage.yml excluded
src/compose/clarity/service.py                       # status: coverage counts
src/compose/cli/clarity.py                           # `check` command; counts in `status`
src/compose/workflows/schema.py                      # ClarityStep action check-questions
src/compose/runner/steps/clarity.py                  # check-questions
src/compose/cli/runs.py                              # summary line for the check step
src/compose/workflows/builtins/clarity/workflow.yml  # check steps; allowed tool for draft and apply
src/compose/assets/skills/clarity/SKILL.md           # area field, coverage, draft/apply rules, final check
src/compose/assets/skills/clarity-*/SKILL.md         # Unattended: gaps keyed by area; settled areas kept
src/compose/assets/skills/clarity-configure/SKILL.md # config `areas`
tests/unit/test_clarity_coverage.py (new); test_clarity_assets.py, test_clarity_questions.py,
  test_cli_clarity.py, test_clarity_workflow.py, test_api_clarity.py (extended)
docs/clarity.md, docs/cli.md, docs/workflow-reference.md, docs/openapi.json
```

---

## M1 — Areas and the checker

**T1.1 Manifest.** In `templates/clarity/manifest.yml`:

- top level: `question_cap: 10`, with a comment saying what it bounds (gap and conflict
  questions raised per round);
- `companions`: add `coverage.yml: coverage.yml`;
- every entry under `documents` gets `areas`, a list of

  ```yaml
  areas:
    - {id: stack, ask: person, what: "The languages, frameworks and services the application is built on, and what may be added."}
  ```

  using the table in the design's section 1 (ids and `ask` rules as given; write each
  `what` as one sentence that says what must be settled). The two areas that hold several
  items also get `multiple: true`: `goal/open-questions.md#blocking-unknowns` and
  `decisions/index.md#decisions`, both `ask: person`;
- a comment block above `documents` explaining `areas`, `ask: person | default` and
  `multiple`, in the manifest's existing style.

Check each area list against the document's template and `required_sections`: every
required section must be covered by at least one area. Adjust the list where a template
demands it; keep the `person` rules.

**T1.2 Templates.**

- `templates/clarity/coverage.yml`: a leading comment block (what the file is, the four
  statuses, that skills write it and compose only reads it) then `areas: []` and
  `documents: {}`.
- `templates/clarity/config.yml`: a commented `areas` section in the file's style, with the
  two examples from the design, and `areas` added to the commented custom-document example.
- `templates/clarity/questions.yml`: one comment line: gap and conflict questions name
  their `area`.

**T1.3 `compose/clarity/questions.py`.** Add `area: str | None = None` to `Question`.
Nothing else changes: `extra="allow"` already keeps the key on save.

**T1.4 `compose/clarity/fingerprint.py`.** Add `.clarity/coverage.yml` to `_EXCLUDED_FILES`
and to the module docstring. Without this, writing the record would make a recorded verdict
stale. Check `branch.CLARITY_PATHS` still commits the file (it commits `.clarity/`; add a
test either way).

**T1.5 `compose/clarity/coverage.py`.**

- `COVERAGE_FILE = "coverage.yml"`, `STATUSES = ("settled", "inferred", "needs-person",
  "not-applicable")`.
- `@dataclass(frozen=True) Area`: `id` (the full `<document>#<id>`), `document`, `ask`
  (`"person" | "default"`), `multiple: bool`.
- `effective_areas(clarity: Path) -> tuple[list[Area], int]`: the areas of the effective
  manifest in priority order, and the cap.
  - Load the shipped manifest and `.clarity/config.yml` the way `memory.publish` does.
    Move `memory._load_yaml` and the manifest path into a small shared place (for example
    `compose/clarity/manifest.py`) and use it from both; don't copy it.
  - Effective documents: shipped documents with `mandatory: true`, minus
    `config.mandatory.remove`, plus `config.mandatory.add` (optional shipped documents and
    the custom ones under `config.documents`). Documents under `config.not_applicable` stay
    in: their areas are expected as `not-applicable`.
  - A document with no `areas` gets one `default` area per required section; the id is the
    heading lowercased with runs of non-alphanumerics turned into `-`.
  - Apply `config.areas` overrides (`{<full id>: {ask: …}}`); an override naming an unknown
    area is a problem reported by `check`, not an exception.
  - Order: the document's index in `walk_order` (custom documents after the document named
    by their `walk_after`, else last), then the area's index in its list.
- `load(path) -> Coverage` (`entries: dict[str, Entry]`, `documents: dict[str, str]`), with
  `Entry(area, status, basis, questions: list[str], round)`. Raise `InputError` on invalid
  YAML or a wrong shape, in the style of `questions._read`. A missing file is an empty
  `Coverage`.
- `check(clarity: Path) -> list[str]`: the problems, in plain words, one per line, each
  naming the area or question id. The rules are the design's section 5 list; implement each
  as its own small function so each has its own test:
  1. an effective area with no entry; an entry for an unknown area;
  2. a status outside `STATUSES`; a `settled` or `inferred` entry with an empty `basis`;
  3. a `default` area that is `needs-person` with no pending `conflict` question listed in
     its `questions`;
  4. a pending `gap` or `conflict` question with no `area`, an unknown `area`, or an area
     whose entry is not `needs-person`;
  5. two pending gap/conflict questions with the same `area`, unless the area is `multiple`;
  6. more than the cap of gap and conflict questions with the same `round` (count every
     question of that round, answered or not; skip `obsolete`);
  7. an entry listing a question id that isn't in `questions.yml`;
  8. an effective document with no hash under `documents`.

  "Pending" is `Question.is_pending`. Answered, obsolete and applied questions are never
  checked, so files from before this change pass rules 4–5. When `coverage.yml` is missing,
  return the single problem "no coverage record (.clarity/coverage.yml)".
- `counts(clarity: Path) -> dict[str, int] | None`: entries per status, `None` when the
  file is missing.

**T1.6 Tests.**

- `tests/unit/test_clarity_coverage.py`: a fixture that scaffolds a `.clarity/` with a valid
  record (build it from `effective_areas`, so it follows the manifest), then one test per
  rule that breaks exactly one thing and expects exactly one problem naming it; a clean
  record gives `[]`; config `mandatory.remove`, `mandatory.add` with a custom document
  (with and without declared `areas`), `areas` overrides, and `not_applicable`; legacy
  questions (answered, no `area`) pass; a shared conflict question listed by two areas
  passes; a `multiple` area with three pending questions passes; cap of 10 with 11 in one
  round fails and 10 + 1 in the next round passes.
- `tests/unit/test_clarity_assets.py`: every document has `areas`; ids are kebab-case and
  unique within the document; `ask` is `person` or `default`; exactly the two named areas
  are `multiple`; every required section is covered (keep a small explicit map in the test
  from section heading to the area ids that cover it); `coverage.yml` is a companion with a
  template; the starter config's commented `areas` example names real areas.
- `tests/unit/test_clarity_questions.py`: `area` survives a load, `record`, reload.
- A fingerprint test: adding or changing `.clarity/coverage.yml` leaves `of_dir` unchanged.

---

## M2 — Wire the check into compose

**T2.1 `compose clarity check`.** In `cli/clarity.py`:

```text
compose clarity check [--dir PATH] [--json]
```

Reads `<dir>/.clarity` (default: the current directory). It does not open the store and
needs no registered repository. Prints "Question checks: ok" or one line per problem, and
exits 1 when there are problems (2 when there is no `.clarity/`). `--json` prints
`{"ok": bool, "problems": [...], "counts": {...} | null}`.

**T2.2 Step action.** `workflows/schema.py`: add `"check-questions"` to `ClarityStep.action`
(and to `CLARITY_ACTIONS` if that list exists). `runner/steps/clarity.py`: for
`check-questions`, call `coverage.check(workdir / ".clarity")`, emit
`clarity_question_checks` with `exec_id`, `count` and `problems`, and return
`Outcome.ok(count=…, problems=[…])`. An `InputError` from loading becomes one problem; the
step never fails.

**T2.3 Workflow.** In `builtins/clarity/workflow.yml` (bump `version` to `1.2.0`):

- add `"Bash(compose clarity check:*)"` to `allowed_tools` of `draft` and `apply`;
- add a quiet `check-questions` step after `draft` (`id: check-draft`) and after `apply`
  inside the loop (`id: check-apply`), before `count`.

Check how the Copilot engine maps `allowed_tools`; if it needs its own entry, add it the
way the existing awk and `git hash-object` entries are handled.

**T2.4 Run summary and status.**

- `cli/runs.py`: when a `check-questions` step reported problems, the run summary shows
  "Question checks: <n> problems" followed by the list; nothing when there are none. Follow
  how the clarity verdict line is rendered there.
- `clarity/service.py` `status`: add `"coverage": counts | None`. `cli/clarity.py` `status`
  prints "Areas: 31 settled, 18 inferred, 4 need a person, 2 not applicable" when present.
  Update `docs/openapi.json` if the API returns the same status object (it does today for
  the other keys; regenerate it the way `tests/unit/test_release_docs.py` expects).

**T2.5 Tests.** `test_cli_clarity.py`: `check` on a clean folder (exit 0), with problems
(exit 1, lines), with no `.clarity/` (exit 2), `--json`, and from a directory that is not a
registered repo; `status` shows the counts. `test_clarity_workflow.py`: with the fake engine
writing a bad record, the run still completes, the step output carries the problems and the
event is emitted; with a good record, `count` is 0. `test_loader.py`/schema: the new action
is accepted in built-in workflows only. `test_api_clarity.py`: `coverage` in the status
payload.

---

## M3 — The skills

Prompt changes only. Keep each skill's voice and length; replace text, don't append
duplicates. The asset tests pin wording, so update them in the same commit.

**T3.1 `clarity/SKILL.md`.**

- **Where things are**: add `.clarity/coverage.yml` (the record of every area's rating) and
  the manifest's `areas` and `question_cap`.
- **The questions file**: add the `area` field (gap and conflict questions: the full area
  id; null for setup, review and approval).
- New section **Areas and the coverage record**, placed before `draft`, holding the
  design's sections 1–4 as rules the model follows:
  - the two `ask` rules, stated as the test for each status;
  - "nothing stated, nothing to infer" for a `default` area: say so in the document, add
    the practice a builder should follow if one applies, invent nothing, basis "nothing
    stated";
  - the entry shape, one entry per area in manifest order, and the `documents` hashes
    written last, after every body edit, with the `hash_command`;
  - the sticky rule and its three triggers (new material in this run's inputs summary, an
    applied answer, a document whose hash differs from the recorded one);
  - one pass: rate once, don't re-read the result to look for more gaps;
  - conflicts: one question per conflict on the first affected area in manifest order,
    every affected area lists it; several conflicts in one area share a question; new
    material against a `complete` document flips the areas it would change;
  - the two `multiple` areas;
  - the cap and its order (conflicts, blocking unknowns, ADRs, then other gaps in manifest
    order); areas over the cap wait with no question;
  - existing projects: no record yet means rate every area from the documents as they
    stand, areas of `complete` documents `settled` with basis "confirmed document".
- **`draft`**, step 4: replace the first bullet with "rate every area and raise questions
  as **Areas and the coverage record** says"; keep the bullets for blocking open questions
  and ADRs, adding their `area`. Replace "that includes every required section… still
  holding a placeholder" with: a placeholder may remain only in a `needs-person` area.
  Step 5 (carry over): a pending gap or conflict question with no `area` is given one.
  When re-invoking a document skill for a `draft` document, pass that document's coverage
  entries. End-of-run line: add the area counts; in `auto`, name the areas left over the
  cap.
- **`apply`**: an applied answer sets its area(s) to `settled`, basis `Q-### (answered_by)`,
  including "not known" and "leave it out". The review question's `details` list every
  `inferred` entry from `coverage.yml` (area, what was assumed, basis), replacing the free
  listing of inferred rules.
- **Final check** (both phases): run `compose clarity check`, fix what it reports, run it
  again, at most twice; if the command isn't available, apply the rules of the section by
  hand. Report problems that remain in the closing line.
- **Ask a person only what needs a person**: add the sentence that in the unattended phases
  the area's `ask` rule decides, and this section is the intent behind those rules.
- **`interactive`**: one sentence: it neither reads nor writes `coverage.yml`.

**T3.2 Document skills.** In the **Unattended** section of `clarity-problem`,
`clarity-solution`, `clarity-architecture`, `clarity-prd`, `clarity-ux-standards`,
`clarity-api-contracts`, `clarity-data-model`, `clarity-setup-guide`, `clarity-fmea`,
`clarity-message`, `clarity-failure-analysis`, `clarity-failure-management` and
`clarity-decision`, the same short paragraph (adapted to each skill's wording):

- the document's areas and their `ask` rules come from the manifest (and the config's
  overrides);
- when `/clarity` passes coverage entries, leave the text of `settled` and `inferred`
  areas as it is and work only on the rest;
- return gaps keyed by area id, at most one per area, and none for an area you could fill;
- a `default` area is always filled (the "nothing stated" rule); a `[TBD — …]` note is
  left only in a `person` area nothing states.

`clarity-failure-brainstorm` writes working files only; it needs no change beyond a check
that it returns no gaps of its own.

**T3.3 `clarity-problem`.** In its open-questions step: an unknown is `**Blocking:** yes`
only when its possible answers lead to different approaches in `solution/solution.md`;
otherwise it is non-blocking.

**T3.4 `clarity-configure`.** It reads the config's `areas` overrides and keeps them on
rewrite; a custom document may declare `areas`; in proposal form it never changes an `ask`
rule on its own.

**T3.5 Asset tests.** In `test_clarity_assets.py`: the orchestrator names `coverage.yml`,
the `area` field, both `ask` rules, the three sticky triggers, the cap and
`compose clarity check`; every skill listed in T3.2 says it returns gaps by area and keeps
settled areas; `clarity-problem` carries the blocking rule; `interactive` is stated as
outside the record. Update `test_skills_ask_a_person_only_what_needs_one` and
`test_orchestrator_modes_and_phases` for the changed wording.

---

## M4 — Docs

- `docs/clarity.md`: a section "Areas and the coverage record" (what an area is, the two
  rules, the file, how re-runs use it, how to change a rule in `config.yml`), the `area`
  field in "The questions file", and the cap.
- `docs/cli.md`: `compose clarity check`; the `Areas:` line of `status`.
- `docs/workflow-reference.md`: the `check-questions` action.
- `README.md` only if it lists the clarity commands.
- `test_release_docs.py` passes.

---

## M5 — Proof (manual, real runs)

With the live tests' sample project, from a clean checkout each time:

1. Run `compose clarity` in `auto` mode three times. Collect the `area` of every pending gap
   and conflict question. Target: between any two runs the sets differ by at most two
   areas. `compose clarity check` reports no problems on each.
2. On one result, run `draft` again with no new material. Target: no new gap or conflict
   question, and no `settled` or `inferred` entry changed (`git diff .clarity/coverage.yml`
   shows at most `documents` hashes).

Record the three area sets and the diff in the PR description. If a target is missed, look
at which areas flipped and tighten that area's `what` line or `ask` rule before reaching
for the held-back filter step.

## Out of scope

- `interactive` mode, `clarity-validate`'s rules and the PASS/FAIL verdict.
- `compose-clarify` and the other `compose-*` skills.
- An independent filter step with a fresh reader (the design's approach B).
- Publishing `coverage.yml` to `.compose/memory/`.
