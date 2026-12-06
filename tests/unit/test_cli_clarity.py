"""``compose clarity …`` over the fake engine standing in for the clarity skills."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient
from typer.testing import Result

from compose.api.app import create_app
from compose.cli import clarity as clarity_cli
from compose.cli import runs
from compose.cli.common import open_store
from compose.core import store
from compose.core.home import Home
from compose.core.models import Run, RunStatus
from compose.engines.claude import install as installer
from compose.engines.fake import FakeEngine
from compose.engines.registry import EngineRegistry
from compose.repos import git, registry
from tests.unit.clarity_helpers import QFILE, skills


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch, compose_home: Path) -> FakeEngine:
    engine = FakeEngine(skills())
    monkeypatch.setattr(runs, "engine_registry", lambda: EngineRegistry({"fake": engine}))
    (compose_home / "config.yml").write_text("defaults: {engine: fake}\n")
    return engine


@pytest.fixture
def repo(cli: Callable[..., Result], git_repo: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    assert cli("repo", "add", str(git_repo)).exit_code == 0
    monkeypatch.chdir(git_repo)
    return git_repo


def as_json(result: Result) -> Any:
    assert result.output.strip(), result.output
    return json.loads(result.output)


def called(fake: FakeEngine) -> list[str]:
    return [f"{task.text} {task.args or ''}".strip() for task, _, _ in fake.calls]


def commit_summary(repo: Path, *, recorded: bool) -> None:
    """A design summary on the clarity branch, recorded by compose or only a draft."""
    who = (
        "approved_by: Rui\napproved_at: 2026-11-26T10:00:00+00:00"
        if recorded
        else ("approved_by: null\napproved_at: null")
    )
    status = "approved" if recorded else "draft"
    text = f"---\nstatus: {status}\nrevision: 1\n{who}\n---\n# D\n\n## Goals\n\n- **G-1** Go.\n"
    git.git(repo, "checkout", "-b", "clarity")
    (repo / ".clarity").mkdir()
    (repo / ".clarity" / "design-summary.md").write_text(text)
    git.git(repo, "add", ".clarity")
    git.git(repo, "commit", "-m", "summary")
    git.git(repo, "checkout", "main")


def test_approved_summary_is_the_first_source(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, home: Home
) -> None:
    commit_summary(repo, recorded=True)
    result = cli("clarity", "docs/", "--mode", "auto", "--json")
    assert result.exit_code == 0, result.output
    data = as_json(result)
    assert data["inputs"]["sources"] == ".clarity/design-summary.md docs/"
    assert data["warnings"] == []
    assert called(fake)[0].startswith("clarity .clarity/design-summary.md docs/")
    with TestClient(create_app(home)) as client:
        url = f"/repos/{repo.name}/foundation/runs"
        saved = client.get(url).json()["runs"][0]
        assert saved["workflow_id"] == "clarity"
        assert client.get(f"{url}/{saved['id']}").json()["verdict"] == "FAIL"


def test_merged_summary_is_the_first_source_without_a_clarity_branch(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    commit_summary(repo, recorded=True)
    git.git(repo, "merge", "--ff-only", "clarity")
    git.git(repo, "branch", "-D", "clarity")
    result = cli("clarity", "docs/", "--mode", "auto", "--json")
    assert result.exit_code == 0, result.output
    assert as_json(result)["inputs"]["sources"] == ".clarity/design-summary.md docs/"


def test_draft_summary_is_skipped_with_a_warning(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    commit_summary(repo, recorded=False)
    result = cli("clarity", "docs/", "--mode", "auto")
    assert result.exit_code == 0, result.output
    assert "unapproved design summary" in result.output
    assert called(fake)[0] == "clarity docs/ draft"


def test_an_explicit_summary_source_appears_once_and_first(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    commit_summary(repo, recorded=True)
    result = cli("clarity", "docs/", ".clarity/design-summary.md", "--mode", "auto", "--json")
    assert result.exit_code == 0, result.output
    assert as_json(result)["inputs"]["sources"] == ".clarity/design-summary.md docs/"


def _interactive_argv(
    cli: Callable[..., Result], monkeypatch: pytest.MonkeyPatch
) -> tuple[Result, list[list[str]]]:
    calls: list[list[str]] = []
    monkeypatch.setattr(clarity_cli, "_has_tty", lambda: True)
    monkeypatch.setattr(installer, "cli_path", lambda: "/opt/bin/claude")
    monkeypatch.setattr(clarity_cli, "_attached", lambda argv, cwd: calls.append(argv) or 0)
    return cli("clarity", "docs/", "--mode", "interactive", "--json"), calls


def test_interactive_gets_the_approved_summary_as_a_source(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    commit_summary(repo, recorded=True)
    _, calls = _interactive_argv(cli, monkeypatch)  # validation may fail: not accounted for
    assert calls == [["/opt/bin/claude", "/clarity .clarity/design-summary.md docs/ interactive"]]


def test_interactive_warns_about_a_draft_summary(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    commit_summary(repo, recorded=False)
    result, calls = _interactive_argv(cli, monkeypatch)
    assert result.exit_code == 0, result.output
    assert "unapproved design summary" in result.stderr
    assert calls == [["/opt/bin/claude", "/clarity docs/ interactive"]]


def test_status_reports_a_draft_summary(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    commit_summary(repo, recorded=False)
    text = cli("clarity", "status").output
    assert "Brainstorm: draft, not approved (finish it with compose brainstorm)" in text


def test_status_reports_the_brainstorm(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    before = as_json(cli("clarity", "status", "--json"))
    assert before["brainstorm"]["summary"]["exists"] is False
    assert {k: v for k, v in before["brainstorm"].items() if k != "summary"} == {
        "accounted": False,
        "active_run": None,
        "turn": None,
        "then_clarity": False,
        "automatic_handoff": None,
        "cleared": False,
    }
    assert "Brainstorm: none" in cli("clarity", "status").output
    commit_summary(repo, recorded=True)
    data = as_json(cli("clarity", "status", "--json"))["brainstorm"]
    assert data["summary"]["revision"] == 1 and data["accounted"] is False
    text = cli("clarity", "status").output
    assert "Brainstorm: approved revision 1, not yet accounted for by clarity" in text


def test_bare_sources_route_to_start(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("clarity", "docs/prd.md", "docs/notes.md", "--mode", "auto", "--json")
    assert result.exit_code == 0, result.output
    data = as_json(result)
    assert data["workflow_id"] == "clarity"
    assert data["status"] == "completed"
    assert data["inputs"] == {"sources": "docs/prd.md docs/notes.md", "mode": "auto"}
    assert data["warnings"] == []
    assert called(fake)[0] == "clarity docs/prd.md docs/notes.md draft"


def test_an_option_first_also_routes_to_start(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("clarity", "--mode", "auto", "--json")
    assert result.exit_code == 0, result.output
    assert as_json(result)["inputs"] == {"sources": "", "mode": "auto"}
    assert called(fake)[0] == "clarity draft"


def test_interactive_without_a_terminal_errors(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("clarity", "docs/", "--mode", "interactive")
    assert result.exit_code == 1
    assert "needs a terminal" in result.output
    assert fake.calls == []


def test_interactive_is_refused_while_a_failed_brainstorm_holds_the_repo(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(clarity_cli, "_has_tty", lambda: True)
    monkeypatch.setattr(installer, "cli_path", lambda: "/opt/bin/claude")
    monkeypatch.setattr(clarity_cli, "_attached", lambda argv, cwd: pytest.fail("attached"))
    with open_store() as (_, db):
        target = registry.resolve_repo(db, None, repo)
        failed = Run(
            id="run_failed_brainstorm",
            repo_id=target.id,
            workflow_id="brainstorm",
            workflow_version="1.0.0",
            status=RunStatus.FAILED,
        )
        store.insert(db, failed)
    result = cli("clarity", "docs/", "--mode", "interactive")
    assert result.exit_code == 1
    assert (
        "Brainstorm run_failed_brainstorm stopped with an error; continue it with"
        " compose brainstorm, or compose abort run_failed_brainstorm"
    ) in result.output


def test_status_shows_a_brainstorm_in_progress(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    with open_store() as (_, db):
        target = registry.resolve_repo(db, None, repo)
        store.insert(
            db,
            Run(
                id="run_brain",
                repo_id=target.id,
                workflow_id="brainstorm",
                workflow_version="1.0.0",
                status=RunStatus.FAILED,
            ),
        )
    data = as_json(cli("clarity", "status", "--json"))["brainstorm"]
    assert data["active_run"]["id"] == "run_brain" and data["turn"] is None
    assert "Brainstorm: in progress (run run_brain)" in cli("clarity", "status").output


def test_interactive_starts_claude_in_the_worktree_then_validates(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    compose_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[list[str], Path]] = []

    def attached(argv: list[str], cwd: Path) -> int:
        calls.append((argv, cwd))
        return 0

    monkeypatch.setattr(clarity_cli, "_has_tty", lambda: True)
    monkeypatch.setattr(installer, "cli_path", lambda: "/opt/bin/claude")
    monkeypatch.setattr(clarity_cli, "_attached", attached)
    result = cli("clarity", "docs/", "--mode", "interactive", "--json")
    assert result.exit_code == 0, result.output
    worktree = (compose_home / "worktrees" / repo.name / "clarity").resolve()
    assert calls == [(["/opt/bin/claude", "/clarity docs/ interactive"], worktree)]
    assert (worktree / ".claude" / "skills" / "clarity" / "SKILL.md").is_file()
    data = as_json(result)
    assert data["workflow_id"] == "clarity-validate" and data["status"] == "completed"
    assert called(fake)[0] == "clarity-validate"


def test_pause_questions_answer_resumes_and_completes(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    main = git.rev_parse(repo, "main")
    started = cli("clarity", "docs/prd.md", "--no-interactive", "--json")
    assert started.exit_code == runs.EXIT_PAUSED, started.output
    run = as_json(started)
    assert [q["id"] for q in run["waiting"]["questions"]] == ["Q-001"]

    listed = cli("clarity", "questions", "--json")
    assert listed.exit_code == 0, listed.output
    assert [q["id"] for q in as_json(listed)] == ["Q-001"]

    first = cli("clarity", "answer", "Q-001", "3", "--json")
    assert first.exit_code == runs.EXIT_PAUSED, first.output  # apply raised the review
    data = as_json(first)
    assert data["id"] == run["id"]
    assert [q["id"] for q in data["waiting"]["questions"]] == ["Q-002"]

    second = cli("clarity", "answer", "Q-002", "confirm", "--json")
    assert second.exit_code == 0, second.output
    assert as_json(second)["status"] == "completed"
    assert git.rev_parse(repo, "main") != main  # PASS merged into the default branch

    worktree = Path(run["worktree"])
    answered = yaml.safe_load((worktree / QFILE).read_text())["questions"]
    assert {q["id"]: q["answered_by"] for q in answered} == {
        "Q-001": "compose-test",
        "Q-002": "compose-test",
    }
    status = as_json(cli("clarity", "status", "--json"))
    assert status["verdict"]["result"] == "PASS" and status["verdict"]["current"] is True
    assert status["build"]["ok"] is True


def test_no_resume_only_records(cli: Callable[..., Result], fake: FakeEngine, repo: Path) -> None:
    run = as_json(cli("clarity", "--no-interactive", "--json"))
    result = cli("clarity", "answer", "Q-001", "3", "--by", "pat", "--no-resume", "--json")
    assert result.exit_code == 0, result.output
    assert as_json(result) == {"recorded": ["Q-001"], "resumed_run": None, "pending": 0}
    detail = as_json(cli("status", run["id"], "--json"))
    assert detail["status"] == "paused"
    assert len(fake.calls) == 1


def test_an_invalid_answer_exits_1_with_the_reasons(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    run = as_json(cli("clarity", "--no-interactive", "--json"))
    result = cli("clarity", "answer", "Q-404", "yes")
    assert result.exit_code == 1
    assert "Q-404: no such question" in result.output
    empty = cli("clarity", "answer", "Q-001", "  ")
    assert empty.exit_code == 1
    assert "Q-001: the answer is empty" in empty.output
    assert as_json(cli("status", run["id"], "--json"))["status"] == "paused"


def test_answer_before_clarity_started_errors(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("clarity", "answer", "Q-001", "3")
    assert result.exit_code == 1
    assert "no clarity questions" in result.output


def test_status_json(cli: Callable[..., Result], fake: FakeEngine, repo: Path) -> None:
    before = as_json(cli("clarity", "status", "--json"))
    assert before["started"] is False and before["verdict"] is None
    assert before["build"] == {"ok": True, "problems": [], "warnings": before["build"]["warnings"]}
    assert "No clarity foundation" in before["build"]["warnings"][0]

    assert cli("clarity", "--mode", "auto").exit_code == 0
    data = as_json(cli("clarity", "status", "--json"))
    assert data["started"] is True and data["branch"] == "clarity"
    assert data["worktree"].endswith("clarity")
    assert data["verdict"]["result"] == "FAIL" and data["verdict"]["current"] is True
    assert data["questions"] == {"pending": 1, "holding": 1, "ids": ["Q-001"]}
    assert data["constitution"]["current"] is True
    assert data["active_run"] is None
    assert data["build"]["ok"] is False
    assert data["build"]["problems"][0]["fix"] == "compose clarity"

    text = cli("clarity", "status")
    assert text.exit_code == 0, text.output
    assert "Verdict: FAIL, current" in text.output and "Questions: 1 pending" in text.output


def test_validate_exits_1_on_fail(cli: Callable[..., Result], fake: FakeEngine, repo: Path) -> None:
    assert cli("clarity", "--mode", "auto").exit_code == 0
    result = cli("clarity", "validate")
    assert result.exit_code == 1, result.output
    assert "Clarity verdict: FAIL" in result.output
    assert called(fake)[-1] == "clarity-validate"


def test_merge_is_pending_without_a_pass(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("clarity", "merge").exit_code == 1  # no clarity branch yet
    assert cli("clarity", "--mode", "auto").exit_code == 0
    result = cli("clarity", "merge", "--json")
    assert result.exit_code == 1
    assert as_json(result) == {"merged": False, "pending_reason": "no PASS verdict is recorded"}


def test_interactive_runs_in_copilot_when_it_is_the_default_engine(
    compose_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from compose.core.home import ensure_home
    from compose.engines.copilot import install as copilot_installer

    (compose_home / "config.yml").write_text("defaults: {engine: copilot}\n")
    monkeypatch.setattr(copilot_installer, "cli_path", lambda: "/opt/bin/copilot")
    program, argv = clarity_cli._conversation(ensure_home(), ["docs/"])
    assert program == "Copilot" and argv[:2] == ["/opt/bin/copilot", "-i"]
    assert argv[2].startswith("/clarity docs/ interactive\n")
    monkeypatch.setattr(copilot_installer, "cli_path", lambda: None)
    with pytest.raises(clarity_cli.RunError, match="Copilot CLI"):
        clarity_cli._conversation(ensure_home(), [])


# ---------------------------------------------------------------------- check


def test_check_reads_the_folder_without_a_registered_repo(
    cli: Callable[..., Result], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from tests.unit.test_clarity_coverage import scaffold

    scaffold(tmp_path)
    result = cli("clarity", "check", "--dir", str(tmp_path))
    assert result.exit_code == 0, result.output
    assert "Question checks: ok" in result.output and "Areas: " in result.output

    monkeypatch.chdir(tmp_path)  # the default folder is the current one
    data = as_json(cli("clarity", "check", "--json"))
    assert data["ok"] is True and data["problems"] == []
    assert data["counts"]["needs-person"] == 0 and data["counts"]["settled"] > 0


def test_check_lists_problems_and_exits_1(cli: Callable[..., Result], tmp_path: Path) -> None:
    from tests.unit.test_clarity_coverage import STACK, change, scaffold

    change(scaffold(tmp_path), STACK, status="settled", basis="")
    result = cli("clarity", "check", "--dir", str(tmp_path))
    assert result.exit_code == 1, result.output
    assert "Question checks: 1 problem" in result.output and STACK in result.output

    as_data = cli("clarity", "check", "--dir", str(tmp_path), "--json")
    assert as_data.exit_code == 1
    data = as_json(as_data)
    assert data["ok"] is False and len(data["problems"]) == 1


def test_check_exits_2_without_a_clarity_folder(cli: Callable[..., Result], tmp_path: Path) -> None:
    assert cli("clarity", "check", "--dir", str(tmp_path)).exit_code == 2


def test_a_run_reports_question_checks_and_status_counts_areas(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    from compose.clarity import coverage

    result = cli("clarity", "--mode", "auto")  # the fake skills write no coverage record
    assert result.exit_code == 0, result.output
    assert "Question checks: 1 problem" in result.output
    assert "no coverage record" in result.output
    status = as_json(cli("clarity", "status", "--json"))
    assert status["coverage"] is None

    worktree = Path(status["worktree"])
    areas = coverage.effective(worktree / ".clarity").areas
    record = {"areas": [{"area": a.id, "status": "inferred", "basis": "x"} for a in areas]}
    (worktree / ".clarity" / "coverage.yml").write_text(yaml.safe_dump(record))
    status = as_json(cli("clarity", "status", "--json"))
    assert status["coverage"]["inferred"] == len(areas)
    assert f"Areas: 0 settled, {len(areas)} inferred" in cli("clarity", "status").output
