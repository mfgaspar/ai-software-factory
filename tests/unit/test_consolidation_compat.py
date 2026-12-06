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
from compose.consolidation import branch, compat, fingerprint, preflight, service, summary
from compose.consolidation import verdict as verdicts
from compose.core.config import load_config
from compose.core.db import Database, _statements, open_database
from compose.core.home import Home
from compose.core.models import Repo
from compose.engines.claude import install
from compose.repos import git, registry
from compose.runner.state import RunFiles
from compose.session.models import Phase
from compose.workflows import loader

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
    home: Home, repo: Repo, git_repo: Path, run_git: Git
) -> None:
    old = _legacy_branch(run_git, git_repo, home, repo)
    before = fingerprint.of_dir(old)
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
    assert compat.migrate_checkout(tmp_path) is False
    assert (tmp_path / ".clarity" / "old.md").read_text() == "old\n"
    assert not (tmp_path / ".consolidation" / "old.md").exists()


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


def test_the_migration_rewrites_legacy_rows(home: Home) -> None:
    db = open_database(home)
    repo_id = "r1"
    db.execute(
        "INSERT INTO repos (id, name, path, created_at) VALUES (?, 'x', '/x', '2026-01-01')",
        (repo_id,),
    )
    for run_id, workflow in (("a", "clarity"), ("b", "brainstorm"), ("c", "automated")):
        db.execute(
            "INSERT INTO runs (id, repo_id, workflow_id, workflow_version, status, created_at)"
            " VALUES (?, ?, ?, '1', 'completed', '2026-01-01')",
            (run_id, repo_id, workflow),
        )
    db.execute(
        "INSERT INTO step_execs (id, run_id, step_id, step_type, status)"
        " VALUES ('s1', 'a', 'verdict', 'clarity', 'completed')"
    )
    db.execute(
        "INSERT INTO audit (id, ts, actor_id, actor_name, action, detail_json, result)"
        " VALUES ('u1', '2026-01-01', 'p', 'P', 'reset_brainstorm', '{}', 'ok')"
    )
    db.execute(
        "INSERT INTO foundation_sessions (id, repo_id, status, created_at)"
        " VALUES ('f1', ?, 'active', '2026-01-01')",
        (repo_id,),
    )
    payloads = [
        {"phase": "fidelity_review", "documents": [{"path": ".clarity/goal/problem.md"}]},
        {"source": "brainstorm", "text": "Who brainstorms?"},
    ]
    for seq, payload in enumerate(payloads):
        db.execute(
            "INSERT INTO session_items (id, session_id, seq, kind, at, payload_json)"
            " VALUES (?, 'f1', ?, 'chapter_started', '2026-01-01', ?)",
            (f"i{seq}", seq, json.dumps(payload)),
        )
    db.execute("INSERT INTO meta (key, value) VALUES ('brainstorm_history_migrated.v2', 'x')")

    sql = (
        Path(compat.__file__).parents[1] / "core/migrations/sqlite/0015_fidelity_consolidation.sql"
    ).read_text()
    for _ in range(2):  # idempotent
        for statement in _statements(sql):
            db.execute(statement)

    workflows = dict(db.execute("SELECT id, workflow_id FROM runs").fetchall())
    assert workflows == {"a": "consolidation", "b": "brainstorming", "c": "automated"}
    assert db.execute("SELECT step_type FROM step_execs").fetchone()[0] == "consolidation"
    assert db.execute("SELECT action FROM audit").fetchone()[0] == "reset_brainstorming"
    stored = [
        json.loads(r[0]) for r in db.execute("SELECT payload_json FROM session_items ORDER BY seq")
    ]
    assert stored[0] == {
        "phase": "fidelity_consolidation",
        "documents": [{"path": ".consolidation/goal/problem.md"}],
    }
    assert stored[1] == {"source": "brainstorming", "text": "Who brainstorms?"}
    keys = [r[0] for r in db.execute("SELECT key FROM meta")]
    assert keys == ["brainstorming_history_migrated.v2"]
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
