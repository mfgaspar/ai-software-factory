# Brainstorm Phase Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional first phase, `compose brainstorm`, that holds a one-question-at-a-time conversation with the engine and produces an approved `.clarity/design-summary.md`. Clarity then reads that summary and must account for every item in it before it can pass.

**Architecture:** A brainstorm is a run of a new built-in, repo-scoped `brainstorm` workflow, in the clarity worktree. A `do-while` repeats two steps:
- `talk`, a new `conversation` step type. Each turn is one engine call that resumes the previous turn's session (`EngineOptions.resume_session`). Between turns the run pauses, waiting for a person's message.
- `check`, a new `check-design-summary` clarity action.

The design summary is parsed by a new `compose.clarity.design` module. Clarity's coverage record gains a `design:` section. `record-verdict` turns PASS into FAIL while that section leaves any design item unaccounted for.

**Tech Stack:** Python 3.11+, pydantic, typer, FastAPI, pytest with the fake engine, Claude Agent SDK (`ClaudeAgentOptions.resume`), Copilot CLI.

**Spec:** `docs/superpowers/specs/2026-11-26-brainstorm-phase-design.md`. Read it before any task. The section numbers cited below (§1–§9) refer to it.

## Global Constraints

- The summary lives at `.clarity/design-summary.md`. A revision in progress lives at `.clarity/design-summary.next.md`, which is excluded from the clarity fingerprint.
- Item IDs are `G-`, `N-`, `A-`, `C-`, `D-` or `O-` plus a number, written bold at the start of a list item (`- **G-1** …`). IDs are never renumbered or reused. A dropped item keeps its ID and gets `(withdrawn: <reason>)`.
- Front matter keys, in this order: `status` (`draft` | `approved`), `revision`, `approved_by`, `approved_at`. Only compose writes `revision`, `approved_by` and `approved_at`. The skill only sets `status`.
- No model judgement in any check. Design-summary checks and design-coverage checks are compose code.
- A repo without an approved design summary behaves exactly as today: same checks, verdict, messages and API shapes. The only addition is the new `brainstorm` key in status output.
- The `conversation` step and the new clarity action are allowed only in built-in workflows, the same rule as `type: clarity`.
- The skill is adapted from obra/superpowers `skills/brainstorming` (MIT). Ship its `LICENSE.txt` and credit it in the README, the way `clarity` credits microsoft/clarity-agent.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Run `uv run pytest tests/unit -q`, `uv run ruff check .` and `uv run mypy src` before each commit. All three must pass.

## Review Focus

1. **Approval without a person's message.** Turn 1 of a revising run starts from a file that is already `approved`, and a skill might also set `approved` on turn 1 by mistake. Either way, the brainstorm must not complete. compose resets `status` to `draft` and waits for the person. The test is in Task 3.
2. **A message sent while no brainstorm is waiting**, because the brainstorm is running or there is none. Expected: 409 or exit 1, and nothing is recorded. An empty or whitespace-only message gives 422 or exit 1 and starts no turn. Tests are in Tasks 7 and 8.
3. **The server restarts mid-turn.** Resuming must rerun that turn with the same person message and the last good session ID. The message must not be lost or sent twice. The test is in Task 3.
4. **A hand-edited summary with a duplicate ID, or with an ID from the approved revision deleted** rather than withdrawn. `check` must name the ID, and clarity's verdict must not pass on that file. Tests are in Tasks 2 and 4.
5. **An engine that can't resume a session** (Copilot, if its CLI has no resume). Expected: the brainstorm refuses before turn 1 with a message that names `--mode interactive`, and does not fail after the first turn. The test is in Task 3.

---

### Task 1: Engines continue a session

**Files:**
- Modify: `src/compose/engines/base.py` (`EngineOptions`, the `Engine` protocol)
- Modify: `src/compose/engines/claude/adapter.py:92-128` (`build_options`), `src/compose/engines/claude/cli.py:34-62` (`build_command`)
- Modify: `src/compose/engines/copilot/cli.py:40-89` (`CopilotOptions`, `build_command`), `src/compose/engines/copilot/adapter.py:129-160`
- Modify: `src/compose/engines/fake.py` (`FakeEngine`)
- Modify: `src/compose/runner/steps/engine.py` (`run_engine`)
- Test: `tests/unit/test_claude_adapter.py`, `tests/unit/test_claude_cli.py`, `tests/unit/test_copilot_engine.py`

**Interfaces:**
- Produces:
  - `EngineOptions.resume_session: str | None = None`.
  - `Engine.resumes_sessions: bool`, set on each engine class.
  - `FakeEngine(..., resumes_sessions: bool = True)`.
  - `run_engine(..., resume_session: str | None = None)`.

- [ ] **Step 1: Write the failing tests**

```python
def test_resume_session_reaches_the_sdk_options(tmp_path):
    opts = build_options(tmp_path, EngineOptions(resume_session="sess-1"))
    assert opts.resume == "sess-1"

def test_cli_transport_passes_resume_as_a_flag(tmp_path):
    argv = build_command(ClaudeAgentOptions(cwd=str(tmp_path), resume="sess-1", cli_path="claude"))
    assert "--resume=sess-1" in argv

def test_no_resume_flag_without_a_session(tmp_path):
    argv = build_command(ClaudeAgentOptions(cwd=str(tmp_path), cli_path="claude"))
    assert not any(a.startswith("--resume") for a in argv)

def test_copilot_passes_resume(tmp_path):
    argv = copilot_cli.build_command(CopilotOptions(cwd=tmp_path, cli_path="copilot", resume_session="s-9"))
    assert "--resume=s-9" in argv
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_claude_adapter.py tests/unit/test_claude_cli.py tests/unit/test_copilot_engine.py -q -k resume`
Expected: FAIL. Either `EngineOptions` has no `resume_session`, or the flag is missing.

- [ ] **Step 3: Implement**

1. Add `resume_session` to `EngineOptions`.
2. Claude: map it to `ClaudeAgentOptions(resume=…)`. In `build_command`, add `add("resume", options.resume)` when it is set.
3. Copilot: add `CopilotOptions.resume_session`, mapped in `build_options`, and `add("resume", …)` in `build_command`.
4. Set `resumes_sessions = True` on `ClaudeEngine` and `CopilotEngine`. First check `copilot --help` on a machine with Copilot installed. If it has no non-interactive resume, set `False` on `CopilotEngine`, drop the flag, and delete the Copilot test.
5. `FakeEngine` stores the constructor argument as `self.resumes_sessions`. It already records every call's `options`.
6. `run_engine` passes `resume_session` into the `EngineOptions` it builds.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/engines src/compose/runner/steps/engine.py tests/unit
git commit -m "Engines can continue a session (resume_session)"
```

---

### Task 2: The design summary module

**Files:**
- Create: `src/compose/clarity/design.py`
- Modify: `src/compose/clarity/fingerprint.py:18-23` (add `.clarity/design-summary.next.md` to `_EXCLUDED_FILES`, and say so in the docstring)
- Test: `tests/unit/test_clarity_design.py`, `tests/unit/test_clarity_branch.py` (fingerprint)

**Interfaces:**
- Produces, in `compose.clarity.design`:
  - `DESIGN_FILE = ".clarity/design-summary.md"`, `NEXT_FILE = ".clarity/design-summary.next.md"`, `PREFIXES = ("G", "N", "A", "C", "D", "O")`
  - `@dataclass(frozen=True) Item(id: str, text: str, withdrawn: bool)`
  - `@dataclass(frozen=True) Summary(status: Literal["draft", "approved"], revision: int, approved_by: str | None, approved_at: str | None, items: tuple[Item, ...])`, with the property `ids -> list[str]`
  - `parse(text: str) -> tuple[Summary | None, list[str]]` returns the summary and its problems. It returns `None` when the front matter is unusable.
  - `load(path: Path) -> Summary | None` returns `None` when the file is missing or unusable.
  - `problems(text: str, previous: Summary | None) -> list[str]` covers front matter, malformed IDs, duplicate IDs, and an ID from `previous` that is no longer present (withdrawn is fine). It does not check `status`.
  - `working_path(workdir: Path) -> Path` returns `NEXT_FILE` when `DESIGN_FILE` exists and is approved, and `DESIGN_FILE` otherwise.
  - `prepare(workdir: Path) -> Path`. When revising and `NEXT_FILE` is missing, it copies `DESIGN_FILE` to `NEXT_FILE`. It then sets the working file's `status` to `draft`, if the file exists, and returns the working path.
  - `is_approved(path: Path) -> bool`
  - `set_draft(path: Path) -> None`
  - `approve(workdir: Path, by: str, at: datetime) -> Summary` fills `approved_by` and `approved_at` with an ISO timestamp in seconds. For a revision, it sets `revision` to the previous revision plus 1, moves `NEXT_FILE` over `DESIGN_FILE`, and deletes `NEXT_FILE`. A first brainstorm gets `revision: 1`.
  - `brief(workdir: Path) -> dict[str, Any]` returns `{exists, status, revision, approved_by, approved_at, revising, items: {"G": n, …}}`, where withdrawn items don't count.

Item line regex: `^\s*-\s+\*\*([A-Z])-(\d+)\*\*\s*(.*)$`. A letter outside `PREFIXES` is a problem. `(withdrawn:` anywhere in the text marks an item withdrawn. Front matter is the YAML between the first two `---` lines. Rewrite only the front matter and leave the body byte for byte.

- [ ] **Step 1: Write the failing tests**

```python
SAMPLE = "---\nstatus: draft\nrevision: 1\napproved_by: null\napproved_at: null\n---\n# X\n## Goals\n- **G-1** Fast\n- **G-2** Cheap (withdrawn: out of scope)\n## Constraints\n- **C-1** Python\n"

def test_parse_reads_items_and_withdrawn():
    summary, found = design.parse(SAMPLE)
    assert found == []
    assert summary.ids == ["G-1", "G-2", "C-1"]
    assert [i.withdrawn for i in summary.items] == [False, True, False]

def test_duplicate_and_unknown_prefix_are_problems():
    found = design.problems(SAMPLE + "- **G-1** Again\n- **X-1** What\n", None)
    assert any("G-1" in p and "duplicate" in p for p in found)
    assert any("X-1" in p for p in found)

def test_deleted_id_from_previous_revision_is_a_problem():
    previous, _ = design.parse(SAMPLE)
    found = design.problems(SAMPLE.replace("- **C-1** Python\n", ""), previous)
    assert found == ["C-1 was in revision 1 and is gone; mark it (withdrawn: <reason>) instead"]

def test_revision_works_in_next_and_approve_promotes(tmp_path):
    write(tmp_path / design.DESIGN_FILE, SAMPLE.replace("status: draft", "status: approved"))
    working = design.prepare(tmp_path)
    assert working == tmp_path / design.NEXT_FILE
    assert design.load(working).status == "draft"
    assert design.load(tmp_path / design.DESIGN_FILE).status == "approved"   # untouched
    working.write_text(working.read_text().replace("status: draft", "status: approved"))
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert (done.revision, done.approved_by) == (2, "Rui")
    assert not (tmp_path / design.NEXT_FILE).exists()

def test_next_file_is_not_fingerprinted(git_repo):
    before = fingerprint.of_dir(git_repo)
    write(git_repo / design.NEXT_FILE, SAMPLE)
    assert fingerprint.of_dir(git_repo) == before
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_clarity_design.py -q`
Expected: FAIL, because there is no module `compose.clarity.design`.

- [ ] **Step 3: Implement `compose/clarity/design.py`** with the interfaces above, and update the fingerprint exclusion.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/clarity tests/unit
git commit -m "The design summary: parse, check, revise and approve"
```

---

### Task 3: The `conversation` step

**Files:**
- Modify: `src/compose/workflows/schema.py`. Add `ConversationStep` next to `CommandStep`, add it to the `Step` union and to `ENGINE_STEP_TYPES`, and extend the built-in-only validation that covers `ClarityStep`.
- Create: `src/compose/runner/steps/conversation.py`
- Modify: `src/compose/runner/runner.py`:
  - Register the executor in the leaf executors at `:84`.
  - Add `Interaction.ask_message`.
  - Add `message` and `by` to `resume` and `prepare_resume` at `:1156-1184`.
  - Make `_waiting_for` say "is waiting for your message".
- Modify: `src/compose/runner/state.py`. Add `RunState.messages: dict[str, dict[str, str]]` (key to `{text, by}`) and `RunState.conversations: dict[str, dict[str, Any]]` (step id to `{session_id, turn, fixes, approved_by}`).
- Modify: `src/compose/tracking/views.py`:
  - `waiting_message(home, run) -> dict | None` returns `{step_id, kind: "message", turn, reply}`.
  - `_waiting` merges it in.
  - `conversation(home, run) -> list[dict]`.
- Test: `tests/unit/test_conversation_step.py`

**Interfaces:**
- Consumes:
  - From Task 1: `run_engine(..., resume_session=)` and `Engine.resumes_sessions`.
  - From Task 2: `design.prepare`, `design.working_path`, `design.is_approved`, `design.set_draft`.
- Produces:
  - The `ConversationStep` model: `type: "conversation"`, `command: str` (the skill for turn 1), `input: CommandInput`, `limits: Limits`, `max_fix_turns: int = 3`, plus the `EngineSettings` fields.
  - Events:
    - `person_message {exec_id, turn, by, text}`, written before the turn runs.
    - `agent_reply {exec_id, turn, text}`.
    - `message_waiting {exec_id, step_id, key, turn, reply}`.
  - Step output: `{turn: int, approved: bool, session_id: str | None, reply: str}`.
  - `Interaction.ask_message: Callable[[str], str | None] | None`. It receives the last reply and returns the person's message, or `None` to leave the run paused.
  - `Runner.prepare_resume(run_id, inputs=None, *, choice=None, message: str | None = None, by: str | None = None)`. A message for a run not paused at a `conversation` step raises `RunError("Run … is not waiting for a message")`.
  - `views.conversation(home, run) -> list[{turn, from: "person" | "agent", by?, text, at}]`, read from the two events in log order.

Executor behaviour, in `execute(rc, step, row, scope)` with `conv = rc.state.conversations.setdefault(step.id, {...})`:

1. **First turn** (`conv.turn == 0`). If the engine has `resumes_sessions = False`, return `Outcome.failed("<engine> can't continue a session; use compose brainstorm --mode interactive")`. Otherwise call `design.prepare(rc.worktree)`. The task is `EngineTask.skill(step.command, args)`, with the args rendered like `CommandStep` (sources plus the `opening` input). `by = rc.run.started_by`.
2. **Fix turn.** `rc.results["check"]["output"]["problems"]` is non-empty. Count the turn in `conv.fixes`. Past `step.max_fix_turns`, fail with the problems joined. The prompt is `"Fix only the format of the design summary; change no item's meaning:\n- " + problems`, and `by = "compose"`.
3. **Person turn.** Take `rc.state.messages[key]`, or else call `interaction.ask_message(last_reply)` when the run is interactive. If neither gives a message, emit `message_waiting` and raise `RunPaused(step.id, "waiting for your message")`. Emit `person_message`.
4. Run the engine with `resume_session=conv.session_id` (`None` on turn 1). On failure, return the failed outcome and keep `rc.state.messages[key]`, so a resume reruns the same message. On success, pop the message, store `session_id`, increment `turn`, and emit `agent_reply`.
5. **Approval.**
   - The working file is approved after a person turn: set `conv.approved_by = by` and `approved = True`.
   - It is approved after turn 1: call `design.set_draft` and set `approved = False`.
   - After a fix turn, keep the earlier `approved_by`.

- [ ] **Step 1: Write the failing tests**

These use an inline built-in-flagged workflow. Copy how `test_clarity_workflow.py` loads `type: clarity` steps, using a do-while around `talk` and a stub `check`.

```python
def test_pauses_for_a_message_and_resumes_the_session(env): ...
    # turn 1 runs the skill; run pauses; waiting.kind == "message" with turn 1's final text
    # prepare_resume(message="Use Postgres", by="Rui"); run again
    # second engine call: task.kind == "prompt", task.text == "Use Postgres",
    # options.resume_session == "fake-session"
    # views.conversation == [agent t1, person t2 "Use Postgres" by Rui, agent t2]

def test_approval_on_turn_one_is_reset_to_draft(env): ...
    # the turn-1 script writes design-summary.md with status: approved
    # output approved is False; the file says status: draft; run paused

def test_failed_turn_keeps_the_message_for_resume(env): ...
    # the turn-2 script fails; run FAILED; resume with no new message
    # turn 2 reruns with text "Use Postgres", resume_session from turn 1; person_message logged once

def test_engine_without_resume_refuses_before_turn_one(env): ...
    # FakeEngine(resumes_sessions=False): run FAILED, error mentions "--mode interactive",
    # fake.calls == []

def test_message_for_a_run_not_waiting_is_refused(env): ...
    # a run paused at a gate: prepare_resume(message="x") raises RunError("… not waiting for a message")
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_conversation_step.py -q`
Expected: FAIL, because the step type `conversation` is unknown.

- [ ] **Step 3: Implement** the schema model, the executor, the state fields, `prepare_resume(message, by)`, `Interaction.ask_message` and the views.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/workflows/schema.py src/compose/runner src/compose/tracking/views.py tests/unit
git commit -m "A conversation step: one engine turn per message, resuming the session"
```

---

### Task 4: The `brainstorm` workflow and the foundation lock

**Files:**
- Create: `src/compose/workflows/builtins/brainstorm/workflow.yml`
- Modify: `src/compose/workflows/schema.py:290-305`. Add `"check-design-summary"` to `CLARITY_ACTIONS` and to the `ClarityStep.action` literal.
- Modify: `src/compose/runner/steps/clarity.py`:
  - Add the `check-design-summary` action.
  - Make `CLARITY_WORKFLOWS = ("clarity", "clarity-validate", "brainstorm")`.
  - Make `mode_of` return `"brainstorm"` for that workflow.
- Modify: `src/compose/runner/runner.py:782-797` (`_check_no_repo_run`). A `failed` root run of workflow `brainstorm` also holds the lock. The message becomes `Repo {name} already has an active foundation run ({id}, {workflow}); answer it, or compose abort {id}`.
- Modify: `src/compose/clarity/service.py`. Add `foundation_run(db, repo) -> Run | None`, which is `active_run`, or else the newest failed `brainstorm` root run with no later root run of the same repo. Use it in the interactive clarity path in `cli/clarity.py:229`.
- Test: `tests/unit/test_brainstorm_workflow.py`, `tests/unit/test_builtin_workflows.py`, `tests/unit/test_repo_scoped_runs.py`

**Interfaces:**
- Consumes:
  - From Task 2: `design.working_path`, `design.problems`, `design.load`, `design.approve`, `design.is_approved`.
  - From Task 3: `rc.state.conversations["talk"]["approved_by"]`.
- Produces:
  - `check-design-summary` output: `{ok: bool, approved: bool, problems: list[str]}`. When the working file isn't approved, it returns `ok=False, problems=[]`. When it is approved and has problems, it returns `ok=False` with the problems. When it is approved and clean, it calls `design.approve(rc.worktree, by, now)` and returns `ok=True`. The check never fails the step.
  - The `brainstorm` workflow (`scope: repo`, version `1.0.0`):
    - Inputs: `sources` (default `""`), `opening` (default `""`), `reasoning` (default `""`).
    - Steps: a `conversation` do-while with `max_iterations: 500` and condition `{{ not steps.check.output.ok }}`, holding `talk` (`type: conversation`, `command: clarity-brainstorm`, `input.args: "{{ inputs.sources }} {{ inputs.opening }}"`, `model: "{{ inputs.reasoning }}"`) and then `check` (`type: clarity`, `action: check-design-summary`). After the loop comes `commit` (`type: clarity`, `action: commit`).

- [ ] **Step 1: Write the failing tests**

```python
def test_brainstorm_end_to_end_approves_and_commits(env): ...
    # turn 1 writes a draft summary; message "approve" → turn 2 sets status: approved
    # run COMPLETED; design-summary.md approved_by == the message's by, revision 1
    # the clarity branch has a commit "clarity: brainstorm run <id>"

def test_format_problem_gets_a_fix_turn_without_a_person(env): ...
    # turn 2 approves with a duplicate G-1; check → problems; turn 3 is a prompt starting
    # "Fix only the format", with no pause between; approved_by still the person's

def test_three_failed_fixes_fail_the_run(env): ...  # error lists the problems

def test_revision_bumps_and_keeps_the_approved_file_until_done(env): ...
    # approved revision 1 committed; a new brainstorm pauses after turn 1: the DESIGN_FILE bytes
    # are unchanged, NEXT_FILE is a draft; approve → revision 2, NEXT_FILE gone

def test_failed_brainstorm_holds_the_foundation_lock(env): ...
    # failed brainstorm → create_run(repo, "clarity") raises RunError naming the run and "compose abort"

def test_clarity_and_brainstorm_exclude_each_other(env): ...  # a paused clarity run blocks a brainstorm
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_brainstorm_workflow.py -q`
Expected: FAIL, because there is no built-in workflow `brainstorm`.

- [ ] **Step 3: Implement** the workflow file, the action, the commit inclusion and the lock.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS. `test_builtin_workflows.py` loads every built-in, including the new one.

- [ ] **Step 5: Commit**

```bash
git add src/compose tests/unit
git commit -m "The brainstorm workflow, its summary check and one foundation run per repo"
```

---

### Task 5: Clarity must account for every design item

**Files:**
- Modify: `src/compose/clarity/coverage.py`:
  - `Coverage` gains `design: DesignCoverage | None`.
  - `load` reads the `design:` section.
  - Add `design_problems`.
  - `check()` includes design problems as strings prefixed `design:`.
- Modify: `src/compose/clarity/verdict.py`:
  - `Verdict.design_problems: tuple[dict[str, str], ...] = ()`.
  - `write` adds `design_problems` only when it is non-empty, so verdict files stay byte-identical without a summary.
  - `from_text` reads it.
- Modify: `src/compose/runner/steps/clarity.py:52-64` (`record-verdict`)
- Modify: the coverage template under `src/compose/assets/templates/clarity/`. Add an empty `design:` section, commented out.
- Test: `tests/unit/test_clarity_coverage.py`, `tests/unit/test_clarity_verdict.py`, `tests/unit/test_clarity_workflow.py`

**Interfaces:**
- Consumes, from Task 2: `design.load`, `design.DESIGN_FILE`.
- Produces:
  - `@dataclass(frozen=True) DesignEntry(id: str, covered_by: tuple[str, ...], questions: tuple[str, ...], not_applicable: str | None)`
  - `@dataclass(frozen=True) DesignCoverage(revision: int | None, items: dict[str, DesignEntry])`
  - `coverage.design_problems(clarity: Path) -> list[dict[str, str]]`, each `{id, problem}` with `id` set to `"-"` for record-level problems. It returns an empty list when there is no approved `design-summary.md`. The rules are in §5 of the spec:
    - an item with no entry
    - an entry that points at a missing document, area or question
    - a revision mismatch
    - an entry with none of `covered_by`, `questions` or `not_applicable`
    - an entry with only `questions`
    - withdrawn items are exempt
  - A `covered_by` value is valid when it is an area ID from `coverage.effective(clarity)`, or when the path before any `#` exists under `.clarity/`.
  - `record-verdict`: `problems = coverage.design_problems(...)`. When it is non-empty, `found = Verdict("FAIL", (found.incomplete or 0) + len({p["id"] for p in problems}), tuple(problems))`. Emit `clarity_verdict` with `design_problems=len(problems)`.

- [ ] **Step 1: Write the failing tests**

```python
def test_every_design_item_needs_an_entry(clarity_dir):  # approved summary G-1, C-1; design: only G-1
    assert coverage.design_problems(clarity_dir) == [{"id": "C-1", "problem": "no entry in coverage.yml design"}]

def test_only_questions_is_not_yet_covered(clarity_dir): ...   # problem names Q-014
def test_revision_mismatch(clarity_dir): ...                    # id "-", says revision 1 vs 2
def test_covered_by_a_document_or_area(clarity_dir): ...        # "decisions/adr-0003.md" ok when file exists
def test_no_summary_no_design_problems(clarity_dir): assert coverage.design_problems(clarity_dir) == []

def test_model_pass_becomes_fail_on_design_problems(env):  # clarity-validate on the fake engine says PASS
    # verdict.yml result FAIL, incomplete 1, design_problems [{id: C-1, ...}]; no merge

def test_verdict_file_unchanged_without_summary(env): ...  # no design_problems key written
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_clarity_coverage.py tests/unit/test_clarity_verdict.py tests/unit/test_clarity_workflow.py -q`
Expected: FAIL, because there is no `design_problems`.

- [ ] **Step 3: Implement** the coverage dataclasses and check, the verdict field and the `record-verdict` override. `check-draft` and `check-apply` stay advisory and need no change beyond `check()` now listing design problems.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose tests/unit
git commit -m "Clarity can't pass while a design item is unaccounted for"
```

---

### Task 6: Clarity reads the summary, and status shows the brainstorm

**Files:**
- Modify: `src/compose/clarity/service.py`:
  - Add `clarity_sources`.
  - `status()` gains a `brainstorm` key.
  - Add `brainstorm_status`.
- Modify: `src/compose/cli/clarity.py:159-198` (`start`) and `:215-241` (`_interactive`). Pass the sources through `clarity_sources`, and print its warnings through `follow(warnings=…)`. `status` prints one brainstorm line.
- Modify: `src/compose/api/app.py:524-531` (`start_clarity`). Merge the warnings into the response's `warnings`.
- Test: `tests/unit/test_cli_clarity.py`, `tests/unit/test_api_clarity.py`, `tests/unit/test_clarity_workflow.py`

**Interfaces:**
- Consumes:
  - From Task 2: `design.brief`, `design.load`.
  - From Task 4: `service.foundation_run`.
  - From Task 5: `coverage.design_problems`.
- Produces:
  - `service.clarity_sources(home, repo, clarity_branch, sources: list[str]) -> tuple[list[str], list[str]]` returns `(sources, warnings)`. When the clarity worktree's `design-summary.md` is approved, the sources are `[".clarity/design-summary.md", *sources]`, without duplicates. A draft summary leaves the sources unchanged and adds this warning: `An unapproved design summary from an unfinished brainstorm is not used; finish it with compose brainstorm or remove it`.
  - `service.brainstorm_status(db, home, repo, clarity_branch) -> dict` returns `{summary: design.brief(...) or {"exists": False}, active_run: run_brief | None, accounted: bool}`. `accounted` is true when the summary is approved and `design_problems` is empty.
  - `status()["brainstorm"] = brainstorm_status(...)` without `active_run`, which status already carries.
  - The CLI status line reads `Brainstorm: none`, `Brainstorm: in progress (run <id>, turn <n>)`, or `Brainstorm: approved revision <n>, accounted for` (or `not yet accounted for by clarity`).

- [ ] **Step 1: Write the failing tests**

```python
def test_approved_summary_is_the_first_source(env):  # clarity run's first engine call args start with ".clarity/design-summary.md docs/"
def test_draft_summary_is_skipped_with_a_warning(cli, ...):  # stderr contains "unapproved design summary"
def test_status_reports_brainstorm(api_client, ...):  # GET /repos/r/clarity → brainstorm.summary.revision == 1, accounted False
def test_status_without_brainstorm(api_client, ...):  # brainstorm == {"summary": {"exists": False}, "accounted": False}
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_cli_clarity.py tests/unit/test_api_clarity.py -q -k "summary or brainstorm"`
Expected: FAIL.

- [ ] **Step 3: Implement** `clarity_sources`, `brainstorm_status`, the status key, and the call sites.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose tests/unit
git commit -m "Clarity drafts from the approved design summary; status shows the brainstorm"
```

---

### Task 7: `compose brainstorm` on the command line

**Files:**
- Create: `src/compose/cli/brainstorm.py`
- Modify: `src/compose/cli/app.py:16-31`. Add `app.add_typer(brainstorm.app, name="brainstorm")`.
- Test: `tests/unit/test_cli_brainstorm.py`

**Interfaces:**
- Consumes:
  - From Task 3: `Interaction.ask_message`, `Runner.prepare_resume(message=, by=)`, `views.waiting_message`.
  - From Task 4: `service.foundation_run`.
  - From Task 6: `service.brainstorm_status`.
  - Existing code: `_SourcesGroup` from `cli/clarity.py` (move it to `cli/common.py`), `answerer` from `runner/steps/questions.py`, and `follow`, `open_store`, `registry.resolve_repo` and `handle_errors` as `cli/clarity.py` uses them.
- Produces:
  - `compose brainstorm [SOURCES...] [--mode chat|interactive] [-d] [--json] [--repo] [-v]`, through a hidden `start` command.
  - `compose brainstorm say MESSAGE [--repo] [--json]`
  - `compose brainstorm status [--repo] [--json]`

Behaviour (spec §7):
- **`start`.**
  - When `foundation_run` is a paused or failed brainstorm, print its last reply and resume it, without creating a run.
  - When it is any other run, refuse with the lock message.
  - In `chat` mode with no `-d`, the command needs a TTY (`_has_tty`) and runs with `Interaction(interactive=True, ask_message=prompt)`:
    - `prompt` prints the reply and reads one line with `console.input("you> ")`.
    - Empty input or EOF returns `None`, which leaves the run paused, and prints `Paused. Continue with compose brainstorm or compose brainstorm say "…"`.
    - `/abort` raises `RunAborted("aborted at the prompt")`.
  - `-d` launches the run, returns once it pauses, and prints the reply.
  - `--mode interactive` mirrors `cli/clarity.py:_interactive` with the `clarity-brainstorm` skill, calling `design.prepare` before it starts the engine. When the session ends:
    - If the working file is approved and `design.problems` is empty, it calls `design.approve(worktree, answerer(worktree), now)` and `branch.commit_paths(worktree, "clarity: brainstorm interactive")`, then prints the revision.
    - Otherwise it prints the problems, or "not approved; the draft is kept", and exits 1.
    - This mode has no per-turn tracking, as the spec says.
- **`say`.**
  - An empty or whitespace message exits 1 with "nothing to say".
  - When no brainstorm is waiting for a message, it exits 1 with `No brainstorm is waiting for a message in <repo>`.
  - Otherwise it calls `prepare_resume(message=…, by=answerer(worktree))`, runs in the foreground without interaction until the next pause or the end, and prints the reply. `--json` prints `{run_id, turn, reply, status}`.
- **`status`** prints `brainstorm_status`. With `--json`, it prints the dict.

- [ ] **Step 1: Write the failing tests** (with the fake engine wired like `test_cli_clarity.py`)

```python
def test_detached_start_prints_the_first_reply(cli, ...):  # exit 0, output has turn-1 final text
def test_say_runs_a_turn_and_prints_the_reply(cli, ...):   # "say 'Use Postgres'" → second call prompt == "Use Postgres"
def test_say_with_nothing_waiting_exits_1(cli, ...):       # message names the repo; no engine call
def test_say_empty_message_exits_1(cli, ...):              # "nothing to say"; no engine call
def test_start_continues_a_paused_brainstorm(cli, ...):    # second start creates no new run
def test_chat_without_a_terminal_refuses(cli, ...):        # suggests -d
def test_interactive_approves_and_commits_after_the_session(cli, monkeypatch, ...):
    # _attached stubbed to write an approved summary → exit 0, revision 1, a commit on the clarity branch
def test_interactive_unapproved_keeps_the_draft(cli, monkeypatch, ...):  # exit 1, file still draft
def test_status_json(cli, ...):                            # keys summary, active_run, accounted
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_cli_brainstorm.py -q`
Expected: FAIL, because there is no `brainstorm` command.

- [ ] **Step 3: Implement** `cli/brainstorm.py`.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/cli tests/unit
git commit -m "compose brainstorm: chat, say and status"
```

---

### Task 8: The HTTP API

**Files:**
- Modify: `src/compose/api/app.py`. Add the request models `StartBrainstorm` and `BrainstormMessage` next to `StartClarity`, and the four routes after the clarity routes.
- Modify: `docs/openapi.json`, regenerated the way the existing test or script does it (see `tests/unit/test_api.py` for the OpenAPI check).
- Test: `tests/unit/test_api_brainstorm.py`

**Interfaces:**
- Consumes: Task 3 (`prepare_resume(message=, by=)`, `views.waiting_message`, `views.conversation`), Task 4 (`service.foundation_run`) and Task 6 (`service.brainstorm_status`).
- Produces:
  - `StartBrainstorm(sources: list[str] = [], message: str | None = None, by: str | None = None)`
  - `BrainstormMessage(message: str = Field(min_length=1), by: str = Field(min_length=1))`, with a whitespace-only message rejected with 422.
  - `POST /repos/{repo}/brainstorm` returns 202 with the run brief, `run_id` and `warnings`. It resumes a paused or failed brainstorm when there is one. A given `message` then becomes the next turn, and for a new run it fills `opening`. A different active foundation run gives 409.
  - `GET /repos/{repo}/brainstorm` returns `service.brainstorm_status`.
  - `GET /repos/{repo}/brainstorm/messages` returns `views.conversation` of the active brainstorm, or else the latest one, or else `[]`.
  - `POST /repos/{repo}/brainstorm/messages` returns 202 `{run_id, turn}`, where `turn` is the turn the message starts. It gives 409 `No brainstorm is waiting for a message` when none is paused at a message, or when the brainstorm is running.

- [ ] **Step 1: Write the failing tests**

```python
def test_start_then_message_then_conversation(client, ...):
    # POST brainstorm → 202; wait for pause; POST messages {"message": "Postgres", "by": "Rui"} → 202 {"turn": 2}
    # GET messages → [agent 1, person 2 by Rui "Postgres", agent 2]

def test_message_while_running_is_409(client, ...): ...
def test_blank_message_is_422(client, ...): ...           # {"message": "  ", "by": "Rui"}
def test_start_while_clarity_paused_is_409(client, ...): ...
def test_start_resumes_a_failed_brainstorm(client, ...): ... # same run_id returned
def test_openapi_lists_brainstorm_routes(client): ...
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_api_brainstorm.py -q`
Expected: FAIL with 404.

- [ ] **Step 3: Implement** the models and routes, then regenerate `docs/openapi.json`.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/api docs/openapi.json tests/unit
git commit -m "Brainstorm over the HTTP API"
```

---

### Task 9: The skills

**Files:**
- Create: `src/compose/assets/skills/clarity-brainstorm/SKILL.md`, `builder-check-prompt.md` and `LICENSE.txt` (MIT, obra/superpowers, with the upstream copyright line)
- Modify: `src/compose/assets/skills/clarity/SKILL.md`. Change its Inputs, draft and apply stages and the coverage-record section.
- Modify: `src/compose/assets/skills/compose/SKILL.md`. Add the brainstorm commands and the three phases.
- Test: `tests/unit/test_clarity_assets.py`, `tests/unit/test_assets.py`

**Interfaces:**
- Consumes: the summary format (Global Constraints) and the `design:` coverage section (Task 5).
- Produces: a skill named `clarity-brainstorm` in its front matter, installed by the existing asset installer with no code change.

What each skill must say:
- **`clarity-brainstorm`** starts from upstream `skills/brainstorming/SKILL.md` and makes the changes in spec §1:
  - It writes to the working file: `.clarity/design-summary.md`, or `.clarity/design-summary.next.md` when an approved summary exists.
  - It uses the stable-ID format, with the withdraw and never-renumber rules.
  - It sets `status: approved` only after the person's explicit approval in their latest message.
  - It never writes `revision`, `approved_by` or `approved_at`.
  - It invokes no other skill at the end, and tells the person to run `compose clarity` next.
  - The visual companion and spikes are removed. The builder check is kept, aimed at a clarity author.
  - It holds the scope line: why, goals, constraints and shape, never a list of features.
  - It ends every turn with exactly one question, or with the approval request.
- **`clarity`**:
  - It reads `.clarity/design-summary.md` first when it is approved.
  - It treats each item as stated by a person (`basis: "design-summary.md G-3"`).
  - `D-` items become rules in their owning document, plus an `accepted` ADR citing the item when the choice is architecture-level.
  - `O-` items become questions on their area.
  - It writes the `design:` section (`revision`, plus `items` with `covered_by`, `questions` or `not_applicable`) in `draft` and `apply`.
  - It runs `compose clarity check` before it ends, which now includes `design:` problems.

- [ ] **Step 1: Write the failing tests**

```python
def test_brainstorm_skill_ships_with_its_license():
    root = assets_dir() / "skills" / "clarity-brainstorm"
    assert "MIT" in (root / "LICENSE.txt").read_text()
    text = (root / "SKILL.md").read_text()
    assert "name: clarity-brainstorm" in text
    assert ".clarity/design-summary.md" in text and ".clarity/design-summary.next.md" in text
    assert "docs/superpowers/specs" not in text and "writing-plans" not in text

def test_clarity_skill_reads_the_design_summary_and_writes_the_design_section():
    text = (assets_dir() / "skills" / "clarity" / "SKILL.md").read_text()
    assert "design-summary.md" in text and "design:" in text and "covered_by" in text
```

- [ ] **Step 2: Run them and check that they fail**

Run: `uv run pytest tests/unit/test_clarity_assets.py -q -k "brainstorm or design"`
Expected: FAIL.

- [ ] **Step 3: Write the skill texts.** Fetch upstream with `npx skills add obra/superpowers@brainstorming` into a scratch directory, never into the repo, then adapt it.

- [ ] **Step 4: Run the tests and check that they pass**

Run: `uv run pytest tests/unit -q`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/compose/assets tests/unit
git commit -m "The clarity-brainstorm skill, and clarity accounting for the design summary"
```

---

### Task 10: Docs and a live check

**Files:**
- Modify: `README.md`. Describe three phases, add `compose brainstorm` to the opening example, and credit obra/superpowers.
- Modify: `docs/clarity.md`. Add a new **Brainstorm** section before `## compose clarity`, covering:
  - the summary format
  - going back
  - the foundation lock
  - the `design:` coverage section and the verdict rule
  - the fingerprint exclusion of `.next.md`
- Modify: `docs/cli.md` (the commands) and `docs/api.md` (the four routes and the `waiting.kind: "message"` shape).
- Modify: `tests/live/test_clarity_live.py`, or create `tests/live/test_brainstorm_live.py`, following the existing live tests' opt-in markers.
- Test: `tests/unit/test_docs_examples.py`, `tests/unit/test_release_docs.py`

- [ ] **Step 1: Write the live test.** Start a brainstorm on a small sample repo with Claude, send two messages including an approval, and assert that the run completes and that `design.load(...).status == "approved"` with at least one `G-` item. Repeat with Copilot when `CopilotEngine.resumes_sessions` is true.

- [ ] **Step 2: Update the docs.** Run `uv run pytest tests/unit/test_docs_examples.py tests/unit/test_release_docs.py -q`. Expected: PASS.

- [ ] **Step 3: Run the live test once.** Run `uv run pytest tests/live/test_brainstorm_live.py -q` with the live opt-in the other live tests use. Expected: PASS. Record the result in the commit message.

- [ ] **Step 4: Run the full suite.** Run `uv run pytest tests/unit -q && uv run ruff check . && uv run mypy src`. Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add README.md docs tests/live
git commit -m "Docs: brainstorm, clarity, build"
```
