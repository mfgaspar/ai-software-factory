"""Data, routes and commands from before Clarity became Fidelity Consolidation (and Brainstorm
Brainstorming) keep working: the legacy names are read, migrated once, or answered to."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from typer.testing import Result

from compose.api.app import create_app
from compose.consolidation import (
    branch,
    compat,
    design,
    fingerprint,
    preflight,
    service,
    summary,
)
from compose.consolidation import verdict as verdicts
from compose.core import locks
from compose.core.config import load_config
from compose.core.db import Database, SqliteDatabase, _statements
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.claude import install
from compose.engines.fake import Script, edit
from compose.repos import git, registry
from compose.runner.state import RunFiles, RunState
from compose.session.models import Phase
from compose.workflows import loader
from tests.unit.runner_helpers import Env

Git = Callable[..., str]

LEGACY_DEFINITION = """
schema_version: "1.0"
workflow: {id: clarity, name: Clarity foundation, version: 1.2.0, scope: repo}
steps:
  - id: draft
    command: clarity
    engine_options:
      allowed_tools: ["Bash(awk:*)", "Bash(compose clarity check:*)"]
  - {id: check-draft, type: clarity, action: check-questions}
  - id: rounds
    type: do-while
    max_iterations: 2
    condition: "{{ false }}"
    steps:
      - {id: questions, type: questions, file: .clarity/questions.yml}
      - {id: apply, command: clarity-failure-brainstorm}
  - {id: validate, command: clarity-validate}
  - {id: verdict, type: clarity, action: record-verdict, from_step: validate}
"""


@pytest.fixture(autouse=True)
def _fresh_migration_cache() -> Iterator[None]:
    compat._migrated.clear()
    yield
    compat._migrated.clear()


@pytest.fixture
def repo(db: Database, home: Home, git_repo: Path) -> Repo:
    return registry.add_repo(db, home, str(git_repo))


def _commit(run_git: Git, cwd: Path, files: dict[str, str], message: str = "docs") -> str:
    for name, text in files.items():
        target = cwd / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text)
        run_git(cwd, "add", name)
    run_git(cwd, "commit", "-q", "-m", message)
    return run_git(cwd, "rev-parse", "HEAD")


LEGACY_DOCS = {
    ".clarity/goal/problem.md": "---\nstatus: complete\n---\n# Problem\n",
    ".clarity/failures/brainstorm/general.md": "notes\n",
    ".clarity/questions.yml": "[]\n",
}


def _legacy_branch(run_git: Git, git_repo: Path, home: Home, repo: Repo) -> Path:
    """A repo as an older compose left it: a ``clarity`` branch checked out in
    ``worktrees/<repo>/clarity`` with ``.clarity/`` committed on it."""
    run_git(git_repo, "branch", "clarity")
    old = home.worktrees / repo.name / "clarity"
    old.parent.mkdir(parents=True, exist_ok=True)
    run_git(git_repo, "worktree", "add", "-q", str(old), "clarity")
    _commit(run_git, old, LEGACY_DOCS)
    return old


# ------------------------------------------------------------------ names


def test_names_map_to_their_current_form() -> None:
    assert compat.workflow_id("clarity") == "consolidation"
    assert compat.workflow_id("brainstorm-check") == "brainstorming-check"
    assert compat.workflow_id("automated") == "automated"
    assert compat.skill("clarity-failure-brainstorm") == "consolidation-failure-brainstorming"
    assert compat.skill("compose-plan") == "compose-plan"
    assert compat.path(".clarity/failures/brainstorm/x.md") == (
        ".consolidation/failures/brainstorming/x.md"
    )
    assert compat.path("docs/clarity.md") == "docs/clarity.md"
    assert Phase("brainstorm") is Phase.BRAINSTORMING
    assert Phase("fidelity_review") is Phase.FIDELITY_CONSOLIDATION


def test_a_legacy_run_definition_loads_with_current_names() -> None:
    definition = loader.parse_workflow(LEGACY_DEFINITION, "definition.yml")
    assert definition.id == "consolidation"
    steps = {where: step for where, step, _ in definition.iter_steps()}
    kinds = {step.id: step.kind for step in steps.values()}
    assert kinds["check-draft"] == "consolidation" and kinds["verdict"] == "consolidation"
    commands = {step.id: getattr(step, "command", None) for step in steps.values()}
    assert commands["draft"] == "consolidation"
    assert commands["apply"] == "consolidation-failure-brainstorming"
    assert commands["validate"] == "consolidation-validate"
    questions = next(s for s in steps.values() if s.id == "questions")
    assert questions.file == ".consolidation/questions.yml"  # type: ignore[attr-defined]
    draft = next(s for s in steps.values() if s.id == "draft")
    assert "Bash(compose consolidation check:*)" in draft.engine_options["allowed_tools"]


def test_a_user_workflow_with_a_legacy_step_type_is_still_refused(tmp_path: Path) -> None:
    file = tmp_path / "workflow.yml"
    file.write_text(LEGACY_DEFINITION.replace("id: clarity,", "id: mine,"))
    with pytest.raises(loader.WorkflowError, match="type consolidation is internal"):
        loader.load_path(file)


def test_a_builtins_legacy_id_resolves_to_it(tmp_path: Path) -> None:
    """``compose run brainstorm``, ``POST /runs {"workflow": "clarity-validate"}`` and a
    ``type: workflow`` step calling ``clarity-validate`` all resolve through the loader."""
    for legacy, current in compat.WORKFLOW_IDS.items():
        assert loader.resolve(legacy, tmp_path).id == current
    caller = loader.parse_workflow(
        "schema_version: '1.0'\nworkflow: {id: mine, name: Mine, version: 1.0.0}\n"
        "steps:\n  - {id: check, type: workflow, workflow: clarity-validate}\n",
        "definition.yml",
    )
    step = next(s for _, s, _ in caller.iter_steps())
    assert step.workflow == "clarity-validate"  # type: ignore[attr-defined]
    assert loader.resolve(step.workflow, tmp_path).id == "consolidation-validate"  # type: ignore[attr-defined]


def test_a_workflow_of_ones_own_called_clarity_keeps_its_id(tmp_path: Path) -> None:
    folder = tmp_path / loader.REPO_WORKFLOWS_DIR / "clarity"
    folder.mkdir(parents=True)
    (folder / "workflow.yml").write_text(
        "schema_version: '1.0'\nworkflow: {id: clarity, name: Mine, version: 1.0.0}\n"
        "steps:\n  - {id: say, prompt: hello}\n"
    )
    found = loader.resolve("clarity", tmp_path)
    assert (found.id, found.source) == ("clarity", "repo")
    assert loader.resolve("brainstorm", tmp_path).id == "brainstorming"  # nobody's own


def test_legacy_events_are_read_with_current_names(tmp_path: Path) -> None:
    files = RunFiles(tmp_path / "run")
    files.create(LEGACY_DEFINITION, {})
    files.append_event({"type": "clarity_verdict", "result": "PASS"})
    files.append_event({"type": "step_started", "step_type": "clarity"})
    files.append_event({"type": "run_started", "workflow": "brainstorm"})
    events = files.read_events()
    assert [e["type"] for e in events[-3:]] == [
        "consolidation_verdict",
        "step_started",
        "run_started",
    ]
    assert events[-2]["step_type"] == "consolidation"
    assert events[-1]["workflow"] == "brainstorming"


def test_the_legacy_verdict_line_is_understood() -> None:
    assert verdicts.parse("done\nCLARITY: PASS").passed
    assert verdicts.parse("CLARITY: FAIL (3 incomplete)").incomplete == 3
    assert verdicts.parse("CONSOLIDATION: PASS").passed


def test_the_legacy_config_section_is_read(home: Home) -> None:
    home.config_path.write_text("clarity: {branch: docs-foundation}\n")
    assert load_config(home).consolidation.branch == "docs-foundation"
    home.config_path.write_text("clarity: {branch: old}\nconsolidation: {branch: new}\n")
    assert load_config(home).consolidation.branch == "new"


# ------------------------------------------------------------------ the repo


def test_legacy_branch_worktree_and_folder_are_migrated_once(
    db: Database, home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    old = _legacy_branch(run_git, git_repo, home, repo)
    before = fingerprint.of_dir(old)
    assert branch.ensure_worktree(home, repo) == old.resolve()  # a run alone never migrates
    assert git.branch_exists(git_repo, "clarity")
    assert service.migrate(db, home, repo, "consolidation") is True
    assert compat.migrated(git_repo)
    workdir = branch.ensure_worktree(home, repo)
    assert workdir == (home.worktrees / repo.name / "consolidation").resolve()
    assert not old.exists()
    assert not git.branch_exists(git_repo, "clarity")
    assert git.current_branch(workdir) == "consolidation"
    assert not (workdir / ".clarity").exists()
    assert (workdir / ".consolidation/goal/problem.md").is_file()
    assert (workdir / ".consolidation/failures/brainstorming/general.md").is_file()
    assert git.changed_paths(workdir) == []  # the rename is committed
    assert "Rename .clarity/" in run_git(workdir, "log", "-1", "--format=%s")
    # the documents are the same documents: their fingerprint didn't change
    assert fingerprint.of_dir(workdir) == before
    head = git.rev_parse(workdir, "HEAD")
    assert branch.ensure_worktree(home, repo) == workdir  # idempotent
    assert git.rev_parse(workdir, "HEAD") == head


def test_a_folder_next_to_an_existing_one_is_not_clobbered(tmp_path: Path) -> None:
    (tmp_path / ".clarity").mkdir()
    (tmp_path / ".clarity" / "old.md").write_text("old\n")
    (tmp_path / ".consolidation").mkdir()
    (tmp_path / ".consolidation" / "new.md").write_text("new\n")
    assert compat.migrate_checkout(tmp_path) is True  # nothing it may do: left as it is
    assert (tmp_path / ".clarity" / "old.md").read_text() == "old\n"
    assert not (tmp_path / ".consolidation" / "old.md").exists()


def test_a_failed_rename_commit_leaves_the_worktree_as_it_was(
    home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    old = _legacy_branch(run_git, git_repo, home, repo)
    (old / ".clarity" / "draft.md").write_text("not committed\n")  # untracked: stays so
    git_dir = Path(run_git(old, "rev-parse", "--absolute-git-dir"))
    lock = git_dir / "index.lock"
    lock.write_text("")  # another git command is running there
    assert compat.migrate_checkout(old) is False
    assert (old / ".clarity" / "goal/problem.md").is_file()
    assert not (old / ".consolidation").exists()
    assert run_git(old, "status", "--porcelain") == "?? .clarity/draft.md"
    lock.unlink()
    assert compat.migrate_checkout(old) is True  # tried again later
    assert run_git(old, "status", "--porcelain") == "?? .consolidation/draft.md"
    committed = run_git(old, "ls-files").splitlines()
    assert ".consolidation/failures/brainstorming/general.md" in committed
    assert not [f for f in committed if f.startswith(".clarity/")]


def test_uncommitted_edits_stay_uncommitted(
    home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    old = _legacy_branch(run_git, git_repo, home, repo)
    (old / ".clarity" / "questions.yml").write_text("- edited\n")
    assert compat.migrate_checkout(old) is True
    assert run_git(old, "show", "HEAD:.consolidation/questions.yml") == "[]"
    assert run_git(old, "status", "--porcelain") == "M .consolidation/questions.yml"


def test_a_branch_the_person_has_checked_out_is_not_renamed(
    db: Database, home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    run_git(git_repo, "switch", "-q", "-c", "clarity")
    assert service.migrate(db, home, repo, "consolidation") is False
    assert git.current_branch(git_repo) == "clarity"
    assert not git.branch_exists(git_repo, "consolidation")
    run_git(git_repo, "switch", "-q", "main")
    assert service.migrate(db, home, repo, "consolidation") is True
    assert git.branch_exists(git_repo, "consolidation")
    assert not git.branch_exists(git_repo, "clarity")


def test_both_branches_leave_the_legacy_one_with_a_warning(
    repo: Repo, git_repo: Path, run_git: Git, tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    run_git(git_repo, "branch", "clarity")
    run_git(git_repo, "branch", "consolidation")
    assert compat.migrate_branch(git_repo, tmp_path, "consolidation") is True
    assert git.branch_exists(git_repo, "clarity")
    assert "both a clarity and a consolidation branch" in caplog.text


def test_the_migration_waits_while_a_run_holds_the_repo_lock(
    db: Database, home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    """A run executing from a terminal (or the server) holds the repo lock: nothing moves
    under it, and the next call, once it is free, does it."""
    old = _legacy_branch(run_git, git_repo, home, repo)
    held = locks.acquire(db, locks.repo_lock_key(repo.id), run_id="run-x")
    assert service.migrate(db, home, repo, "consolidation") is False
    assert (old / ".clarity").is_dir() and git.branch_exists(git_repo, "clarity")
    held.release()
    assert service.migrate(db, home, repo, "consolidation") is True
    assert not old.exists()


BRAINSTORMING_SKILL = "consolidation-brainstorming"
SUMMARY = """---
status: {status}
revision: 1
approved_by: null
approved_at: null
---
# Demo: design summary

## Goals

- **G-1** Count words.
"""


def _to_legacy(env: Env, run: Run) -> Path:
    """Make a paused brainstorming run look as an older compose left it: the ``clarity``
    branch in ``worktrees/<repo>/clarity``, ``.clarity/`` committed there, and the state's
    paths under ``.clarity/``."""
    current = env.worktree(run)
    old = current.parent / "clarity"
    git.git(env.repo_path, "worktree", "move", str(current), str(old))
    git.git(env.repo_path, "branch", "-m", "consolidation", "clarity")
    (old / ".consolidation").rename(old / ".clarity")
    git.git(old, "add", "-A", "--", ".clarity", ".consolidation")
    git.git(old, "commit", "-q", "-m", "older compose")
    files = env.files(run)
    data = json.loads(files.state.read_text())
    data["conversations"]["talk"]["file"] = ".clarity/design-summary.md"
    data["workdir"] = str(old)
    files.state.write_text(json.dumps(data))
    return old


async def test_a_paused_brainstorming_survives_the_migration_at_server_start(
    env: Env,
) -> None:
    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == BRAINSTORMING_SKILL:
            draft = SUMMARY.replace("{status}", "draft")
            return Script(edit(design.DESIGN_FILE, draft), final_text="Approve?")
        approved = SUMMARY.replace("{status}", "approved")
        return Script(edit(design.DESIGN_FILE, approved), final_text="Done.")

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, loader.resolve("brainstorming", None))
    assert run.status is RunStatus.PAUSED, run.error
    old = _to_legacy(env, run).resolve()
    compat._migrated.clear()  # a new process: an older compose left the repo this way

    with TestClient(create_app(env.home)):  # the server starts: the migration runs
        pass
    # the paused session keeps its folder; the branch and .clarity/ are renamed under it
    assert old.is_dir() and not (old.parent / "consolidation").exists()
    assert branch.worktree_path(env.home, env.repo).resolve() == old
    assert git.current_branch(old) == "consolidation"
    assert not (old / ".clarity").exists()
    assert design.load(old / design.DESIGN_FILE) is not None
    assert git.changed_paths(old) == []
    state = env.files(run).read_state()
    assert state.conversations["talk"]["file"] == design.DESIGN_FILE
    assert not compat.migrated(env.repo_path)

    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    task, cwd, _ = env.fake.calls[-1]
    assert cwd.resolve() == old  # the session resumes where it was started
    assert task.text.startswith("Note from compose: the .clarity/ folder has been renamed")
    assert f"now {design.DESIGN_FILE}" in task.text and task.text.endswith("approve")
    summary_ = design.load(old / design.DESIGN_FILE)
    assert summary_ is not None and summary_.status == "approved"
    assert not (old / ".clarity").exists()
    assert compat.LEGACY_FILE_FLAG not in env.files(run).read_state().conversations["talk"]

    # the run is over: now the folder moves too
    assert service.migrate(env.db, env.home, env.repo, "consolidation") is True
    new = (old.parent / "consolidation").resolve()
    assert not old.exists() and new.is_dir()
    assert branch.worktree_path(env.home, env.repo).resolve() == new
    assert git.current_branch(new) == "consolidation"


async def test_a_paused_brainstorming_resumed_without_a_server_is_migrated_first(
    env: Env,
) -> None:
    """A CLI-only user (``compose brainstorming say``/``compose resume``): the run itself
    renames the branch and ``.clarity/`` under its repo lock before its next turn, keeps its
    folder, and the turn finds the design summary; compose's fields are still put back."""

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == BRAINSTORMING_SKILL:
            draft = SUMMARY.replace("{status}", "draft")
            return Script(edit(design.DESIGN_FILE, draft), final_text="Approve?")
        assert (cwd / design.DESIGN_FILE).is_file(), "the turn can't find the summary"
        approved = SUMMARY.replace("{status}", "approved").replace("revision: 1", "revision: 5")
        return Script(edit(design.DESIGN_FILE, approved), final_text="Done.")

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, loader.resolve("brainstorming", None))
    assert run.status is RunStatus.PAUSED, run.error
    old = _to_legacy(env, run).resolve()
    compat._migrated.clear()
    # .clarity/ is still there: the stored path stays valid as it is
    loaded = env.files(run).read_state().conversations["talk"]
    assert loaded["file"] == ".clarity/design-summary.md"
    assert compat.LEGACY_FILE_FLAG not in loaded

    runner = env.runner()
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    task, cwd, _ = env.fake.calls[-1]
    assert cwd.resolve() == old
    assert task.text.startswith("Note from compose: the .clarity/ folder has been renamed")
    assert git.current_branch(old) == "consolidation"
    assert not (old / ".clarity").exists()
    summary_ = design.load(old / design.DESIGN_FILE)
    assert summary_ is not None and summary_.status == "approved"
    assert summary_.revision == 1  # the guard put compose's field back
    state = env.files(run).read_state()
    assert state.conversations["talk"]["file"] == design.DESIGN_FILE
    assert compat.LEGACY_FILE_FLAG not in state.conversations["talk"]


def test_the_handoff_guard_path_follows_the_rename(tmp_path: Path) -> None:
    worktree = tmp_path / "worktrees" / "app" / "clarity"
    (worktree / ".consolidation").mkdir(parents=True)
    guard = {"path": f"{worktree}/.clarity/design-summary.md", "owned": "{}", "recorded": None}
    data = {
        "workdir": str(worktree),
        "conversations": {"talk": {"file": None, "handoff": {"guard": guard}}},
    }
    compat.upgrade_state(data)
    assert guard["path"] == f"{worktree}/.consolidation/design-summary.md"
    kept = f"{worktree}/.clarity/design-summary.md"
    (worktree / ".clarity").mkdir()
    (worktree / ".clarity/design-summary.md").write_text("x\n")
    guard["path"] = kept
    compat.upgrade_state(data)
    assert guard["path"] == kept  # still there: not renamed yet


def test_state_paths_saved_under_clarity_load_in_their_current_place() -> None:
    data = {
        "conversations": {"talk": {"file": ".clarity/design-summary.md", "turn": 2}},
        "completed": {
            "talk": {
                "exec_id": "e",
                "step_id": "talk",
                "status": "completed",
                "result": {"output": {"file": ".clarity/design-summary.md", "n": 1}},
            }
        },
    }
    state = RunState.from_json(data)
    assert state.conversations["talk"]["file"] == ".consolidation/design-summary.md"
    assert state.conversations["talk"][compat.LEGACY_FILE_FLAG] is True
    assert state.completed["talk"].result["output"] == {
        "file": ".consolidation/design-summary.md",
        "n": 1,
    }


def test_a_default_branch_still_on_clarity_is_read_as_it_is(
    home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    """Documents merged before the rename: the default branch has ``.clarity/`` with a PASS
    recorded for it, and no consolidation branch exists."""
    _commit(run_git, git_repo, LEGACY_DOCS)
    fp = fingerprint.of_ref(git_repo, "main")
    assert fp == fingerprint.of_dir(git_repo)
    verdict = {"result": "PASS", "incomplete": 0, "fingerprint": fp, "run_id": None, "at": None}
    memory = f"<!-- memory-index: {fp} -->\n# Project memory\n"
    _commit(
        run_git,
        git_repo,
        {
            ".clarity/verdict.yml": yaml.safe_dump(verdict),
            ".compose/memory/constitution.md": memory,
        },
    )
    assert service.started(repo, "consolidation")
    found = verdicts.read_ref(git_repo, "main")
    assert found is not None and found.fingerprint == fp
    checked = preflight.check(repo)
    assert checked.ok, checked.problems
    listed = summary.summary(git_repo)
    assert listed is not None and listed["documents"] == {"goal/problem.md": "complete"}


def test_preflight_reads_a_legacy_branch_not_yet_renamed(
    home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    _legacy_branch(run_git, git_repo, home, repo)
    checked = preflight.check(repo)
    assert [p.message for p in checked.problems] == [
        "Fidelity Consolidation is in progress on branch `clarity` and hasn't passed yet."
    ]


def test_legacy_installed_skills_are_removed(git_repo: Path) -> None:
    legacy = git_repo / ".claude" / "skills" / "clarity-failure-brainstorm"
    legacy.mkdir(parents=True)
    (legacy / "SKILL.md").write_text("old\n")
    mine = git_repo / ".claude" / "skills" / "clarity-mine"  # not one compose shipped
    mine.mkdir(parents=True)
    old_templates = git_repo / ".compose" / "templates" / "clarity"
    old_templates.mkdir(parents=True)
    (old_templates / "manifest.yml").write_text("old\n")
    install.install(git_repo)
    assert not legacy.exists() and not old_templates.exists()
    assert mine.is_dir()
    assert (git_repo / ".claude/skills/consolidation-failure-brainstorming/SKILL.md").is_file()


# ------------------------------------------------------------------ the database


def test_the_migration_rewrites_legacy_rows(tmp_path: Path) -> None:
    """Migration 0015 on a database an older compose left at version 14."""
    db = SqliteDatabase(tmp_path / "compose.db")
    packaged = db._migrations()
    assert packaged[-1][1] == "0015_fidelity_consolidation.sql"
    db._migrations = lambda: packaged[:14]  # type: ignore[method-assign]
    assert db.migrate() == 14
    db.execute(
        "INSERT INTO repos (id, name, path, created_at) VALUES ('r1', 'x', '/x', '2026-01-01')"
    )
    legacy = {
        "a": "clarity",
        "b": "brainstorm",
        "c": "clarity-validate",
        "d": "brainstorm-check",
        "e": "automated",
    }
    for run_id, workflow in legacy.items():
        db.execute(
            "INSERT INTO runs (id, repo_id, workflow_id, workflow_version, status, created_at)"
            " VALUES (?, 'r1', ?, '1', 'completed', '2026-01-01')",
            (run_id, workflow),
        )
    for number, workflow in enumerate(("clarity-validate", "brainstorm-check", "automated")):
        db.execute(
            "INSERT INTO work_items (id, number, repo_id, type, title, spec, workflow,"
            " created_by, created_at, updated_at)"
            " VALUES (?, ?, 'r1', 'feature', 't', 's', ?, 'p', '2026-01-01', '2026-01-01')",
            (f"w{number}", number + 1, workflow),
        )
    db.execute(
        "INSERT INTO step_execs (id, run_id, step_id, step_type, status)"
        " VALUES ('s1', 'a', 'verdict', 'clarity', 'completed')"
    )
    audits = {
        "u1": ("reset_brainstorm", {"then_clarity": True}),
        "u2": (
            "start_brainstorm",
            {"message": "Add CSV", "then_clarity": False, "clarity_mode": "auto"},
        ),
        "u3": ("start_clarity", {"workflow": "clarity-validate", "mode": "mixed"}),
        "u4": ("create_repo", {"workflow": "brainstorm-check"}),
        "u5": ("create_repo", {"name": "clarity"}),
    }
    for audit_id, (action, detail) in audits.items():
        db.execute(
            "INSERT INTO audit (id, ts, actor_id, actor_name, action, detail_json, result)"
            " VALUES (?, '2026-01-01', 'p', 'P', ?, ?, 'ok')",
            (audit_id, action, json.dumps(detail)),
        )
    db.execute(
        "INSERT INTO foundation_sessions (id, repo_id, status, created_at)"
        " VALUES ('f1', 'r1', 'active', '2026-01-01')"
    )
    payloads = [
        {"phase": "fidelity_review", "documents": [{"path": ".clarity/goal/problem.md"}]},
        {"source": "brainstorm", "text": "Who brainstorms?"},
        {"phase": "brainstorm", "file": ".clarity/failures/brainstorm/general.md"},
        {"text": "No .clarity/ prefix here: docs/.clarity/x"},
    ]
    for seq, payload in enumerate(payloads):
        db.execute(
            "INSERT INTO session_items (id, session_id, seq, kind, at, payload_json)"
            " VALUES (?, 'f1', ?, 'chapter_started', '2026-01-01', ?)",
            (f"i{seq}", seq, json.dumps(payload)),
        )
    db.execute("INSERT INTO meta (key, value) VALUES ('brainstorm_history_migrated.v2', 'x')")

    db._migrations = lambda: packaged  # type: ignore[method-assign]
    assert db.migrate() == 15  # the migration runner applies 0015

    def rows() -> dict[str, Any]:
        return {
            "runs": dict(db.execute("SELECT id, workflow_id FROM runs").fetchall()),
            "work_items": [
                r[0] for r in db.execute("SELECT workflow FROM work_items ORDER BY number")
            ],
            "step_type": db.execute("SELECT step_type FROM step_execs").fetchone()[0],
            "audit": {
                r[0]: (r[1], json.loads(r[2]))
                for r in db.execute("SELECT id, action, detail_json FROM audit")
            },
            "items": [
                json.loads(r[0])
                for r in db.execute("SELECT payload_json FROM session_items ORDER BY seq")
            ],
            "meta": [r[0] for r in db.execute("SELECT key FROM meta")],
        }

    migrated = rows()
    assert migrated["runs"] == {
        "a": "consolidation",
        "b": "brainstorming",
        "c": "consolidation-validate",
        "d": "brainstorming-check",
        "e": "automated",
    }
    assert migrated["work_items"] == ["consolidation-validate", "brainstorming-check", "automated"]
    assert migrated["step_type"] == "consolidation"
    assert migrated["audit"] == {
        "u1": ("reset_brainstorming", {"then_consolidation": True}),
        "u2": (
            "start_brainstorming",
            {"message": "Add CSV", "then_consolidation": False, "consolidation_mode": "auto"},
        ),
        "u3": ("start_consolidation", {"workflow": "consolidation-validate", "mode": "mixed"}),
        "u4": ("create_repo", {"workflow": "brainstorming-check"}),
        "u5": ("create_repo", {"name": "clarity"}),
    }
    assert migrated["items"] == [
        {
            "phase": "fidelity_consolidation",
            "documents": [{"path": ".consolidation/goal/problem.md"}],
        },
        {"source": "brainstorming", "text": "Who brainstorms?"},
        {"phase": "brainstorming", "file": ".consolidation/failures/brainstorming/general.md"},
        {"text": "No .clarity/ prefix here: docs/.clarity/x"},
    ]
    assert migrated["meta"] == ["brainstorming_history_migrated.v2"]

    sql = packaged[-1][2]
    for statement in _statements(sql):  # idempotent: running it again changes nothing
        db.execute(statement)
    assert rows() == migrated
    db.close()


# ------------------------------------------------------------------ API and CLI


@pytest.fixture
def client(home: Home) -> Iterator[TestClient]:
    with TestClient(create_app(home)) as c:
        yield c


def test_legacy_routes_answer_like_the_current_ones(client: TestClient, git_repo: Path) -> None:
    assert client.post("/repos", json={"path": str(git_repo), "name": "app"}).status_code == 201
    for legacy, current in (
        ("/repos/app/clarity", "/repos/app/consolidation"),
        ("/repos/app/clarity/questions", "/repos/app/consolidation/questions"),
        ("/repos/app/brainstorm", "/repos/app/brainstorming"),
        ("/repos/app/brainstorm/messages", "/repos/app/brainstorming/messages"),
    ):
        old, new = client.get(legacy), client.get(current)
        assert (old.status_code, old.json()) == (new.status_code, new.json()), legacy
        assert new.status_code == 200
    schema: dict[str, Any] = client.get("/openapi.json").json()
    assert schema["paths"]["/repos/{repo}/clarity"]["get"]["deprecated"] is True
    assert "deprecated" not in schema["paths"]["/repos/{repo}/consolidation"]["get"]
    assert schema["paths"]["/repos/{repo}/brainstorm/reset"]["post"]["deprecated"] is True


def test_legacy_commands_run_the_current_ones_with_a_note(
    cli: Callable[..., Result], git_repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert cli("repo", "add", str(git_repo)).exit_code == 0
    monkeypatch.chdir(git_repo)
    for legacy, current in (("clarity", "consolidation"), ("brainstorm", "brainstorming")):
        old, new = cli(legacy, "status", "--json"), cli(current, "status", "--json")
        assert old.exit_code == new.exit_code == 0, old.output
        assert json.loads(old.stdout) == json.loads(new.stdout)
        assert old.stderr.strip() == f"compose {legacy} is deprecated; use compose {current}."
        assert new.stderr == ""
    assert "clarity" not in cli("--help").output
