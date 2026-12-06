"""``compose brainstorming …`` over the fake engine standing in for
``/consolidation-brainstorming``."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from typer.testing import CliRunner, Result

from compose.api.app import create_app
from compose.cli import brainstorming as brainstorming_cli
from compose.cli import runs
from compose.cli.app import app
from compose.cli.common import open_store
from compose.consolidation import design
from compose.core import store
from compose.core.home import Home
from compose.core.models import Repo, Run
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.claude import install as installer
from compose.engines.fake import FakeEngine, Script, edit
from compose.engines.registry import EngineRegistry
from compose.repos import git
from compose.runner.steps.questions import answerer
from compose.session import store as sessions
from compose.session.models import ItemKind
from tests.unit.consolidation_helpers import legacy_repo

SKILL = "consolidation-brainstorming"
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
FIRST_REPLY = "What should it store?"


def _summary(status: str) -> str:
    return SUMMARY.replace("{status}", status)


def _script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
    if task.text == SKILL:
        return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text=FIRST_REPLY)
    return Script(final_text=f"Noted: {task.text}. Anything else?")


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch, compose_home: Path) -> FakeEngine:
    engine = FakeEngine(_script)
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


def prompts(fake: FakeEngine) -> list[str]:
    return [task.text for task, _, _ in fake.calls]


def brainstorming_runs() -> list[Run]:
    with open_store() as (_, db):
        return store.select(db, Run, "workflow_id = ?", ("brainstorming",))


def worktree(compose_home: Path, repo: Path) -> Path:
    return (compose_home / "worktrees" / repo.name / "consolidation").resolve()


# ---------------------------------------------------------------------- chat, -d and say


def test_detached_start_prints_the_first_reply(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("brainstorming", "docs/idea.md", "-d")
    assert result.exit_code == 0, result.output
    assert FIRST_REPLY in result.output
    assert 'compose brainstorming say "' in result.output
    assert fake.calls[0][0].args == "docs/idea.md"
    assert len(brainstorming_runs()) == 1


def test_detached_start_json(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, home: Home
) -> None:
    data = as_json(cli("brainstorming", "-d", "--json"))
    assert data["turn"] == 1 and data["reply"] == FIRST_REPLY and data["status"] == "paused"
    assert data["run_id"] == brainstorming_runs()[0].id
    with TestClient(create_app(home)) as client:
        url = f"/repos/{repo.name}/foundation"
        assert client.get(url).json()["working"][0]["path"] == "design-summary.md"
        assert client.get(f"{url}/runs").json()["runs"][0]["id"] == data["run_id"]
        details = client.get(f"{url}/runs/{data['run_id']}").json()
        assert details["messages"][0]["text"] == FIRST_REPLY


def test_say_runs_a_turn_and_prints_the_reply(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    result = cli("brainstorming", "say", "Use Postgres")
    assert result.exit_code == 0, result.output
    assert prompts(fake) == [SKILL, "Use Postgres"]
    assert "Noted: Use Postgres. Anything else?" in result.output
    data = as_json(cli("brainstorming", "say", "Keep it small", "--json"))
    assert data == {
        "run_id": brainstorming_runs()[0].id,
        "turn": 3,
        "reply": "Noted: Keep it small. Anything else?",
        "status": "paused",
    }


def test_say_with_nothing_waiting_exits_1(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("brainstorming", "say", "Use Postgres")
    assert result.exit_code == 1
    assert f"No brainstorming session is waiting for a message in {repo.name}" in result.output
    assert fake.calls == []


def test_say_empty_message_exits_1(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    result = cli("brainstorming", "say", "   ")
    assert result.exit_code == 1
    assert "nothing to say" in result.output
    assert prompts(fake) == [SKILL]


def test_start_continues_a_paused_brainstorming(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    again = cli("brainstorming", "-d")
    assert again.exit_code == 0, again.output
    assert FIRST_REPLY in again.output
    assert len(brainstorming_runs()) == 1
    assert prompts(fake) == [SKILL]


IGNORED = "warning: the sources are ignored: continuing brainstorming"


def test_sources_on_a_paused_brainstorming_are_ignored_with_a_warning(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("brainstorming", "docs/idea.md", "-d").exit_code == 0
    again = cli("brainstorming", "docs/other.md", "-d")
    assert again.exit_code == 0, again.output
    run_id = brainstorming_runs()[0].id
    assert f"{IGNORED} {run_id}" in again.stderr
    assert len([line for line in again.stderr.splitlines() if line.strip()]) == 1
    assert prompts(fake) == [SKILL]
    assert fake.calls[0][0].args == "docs/idea.md"
    assert "warning" not in cli("brainstorming", "-d").stderr  # no sources, no warning


def _failing_turn(fake: FakeEngine) -> list[bool]:
    """Make the first person's turn fail once; the returned flag arms it."""
    armed = [True]

    def script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text != SKILL and armed[0]:
            armed[0] = False
            return Script(fail="engine crashed")
        return _script(task, cwd, options)

    fake.scripts = script
    return armed


def test_say_on_a_failed_brainstorming_reruns_the_turn_then_sends(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    _failing_turn(fake)
    assert cli("brainstorming", "-d").exit_code == 0
    failed = cli("brainstorming", "say", "Use Postgres")
    assert failed.exit_code == 1, failed.output
    assert brainstorming_runs()[0].status.value == "failed"
    result = cli("brainstorming", "say", "Keep it small")
    assert result.exit_code == 0, result.output
    assert prompts(fake) == [SKILL, "Use Postgres", "Use Postgres", "Keep it small"]
    assert "Noted: Keep it small. Anything else?" in result.output
    assert len(brainstorming_runs()) == 1


def test_start_resumes_a_failed_brainstorming(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    _failing_turn(fake)
    assert cli("brainstorming", "-d").exit_code == 0
    assert cli("brainstorming", "say", "Use Postgres").exit_code == 1
    result = cli("brainstorming", "-d")
    assert result.exit_code == 0, result.output
    assert "Noted: Use Postgres. Anything else?" in result.output
    assert prompts(fake) == [SKILL, "Use Postgres", "Use Postgres"]
    assert len(brainstorming_runs()) == 1


def test_sources_on_a_failed_brainstorming_are_ignored_with_a_warning(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    _failing_turn(fake)
    assert cli("brainstorming", "-d").exit_code == 0
    assert cli("brainstorming", "say", "Use Postgres").exit_code == 1
    result = cli("brainstorming", "docs/other.md", "-d")
    assert result.exit_code == 0, result.output
    assert f"{IGNORED} {brainstorming_runs()[0].id}" in result.stderr
    assert prompts(fake) == [SKILL, "Use Postgres", "Use Postgres"]


def test_consolidation_names_the_fix_for_a_failed_brainstorming(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    _failing_turn(fake)
    assert cli("brainstorming", "-d").exit_code == 0
    assert cli("brainstorming", "say", "Use Postgres").exit_code == 1
    run_id = brainstorming_runs()[0].id
    result = cli("consolidation", "docs/", "--mode", "auto")
    assert result.exit_code == 1
    assert (
        f"Brainstorming {run_id} stopped with an error; continue it with compose brainstorming,"
        f" or compose abort {run_id}"
    ) in result.output


def test_status_shows_a_run_waiting_for_a_message(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    text = cli("status", brainstorming_runs()[0].id).output
    assert 'Waiting for your message (turn 1): compose brainstorming say "…"' in text
    assert "Waiting at gate" not in text


def test_chat_without_a_terminal_refuses(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("brainstorming")
    assert result.exit_code == 1
    assert "-d" in result.output
    assert fake.calls == []


def _chat(monkeypatch: pytest.MonkeyPatch, text: str) -> Result:
    monkeypatch.setattr(brainstorming_cli, "_has_tty", lambda: True)
    return CliRunner().invoke(app, ["brainstorming"], input=text)


def test_chat_sends_each_line_and_pauses_on_eof(
    fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = _chat(monkeypatch, "Use Postgres\n")
    assert result.exit_code == 0, result.output
    assert prompts(fake) == [SKILL, "Use Postgres"]
    assert f"agent> {FIRST_REPLY}" in result.output
    assert "agent> Noted: Use Postgres. Anything else?" in result.output
    assert (
        'Paused. Continue with compose brainstorming or compose brainstorming say "…"'
        in result.output
    )
    assert brainstorming_runs()[0].status.value == "paused"


MARKUP_REPLY = "Pick [x] or close the [/note] tag"


def test_chat_prints_markup_in_replies_literally(
    fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    def script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text=MARKUP_REPLY)
        return Script(final_text=f"[bold]{task.text}[/bold] [/note]")

    fake.scripts = script
    result = _chat(monkeypatch, "Use [x] here\n")
    assert result.exit_code == 0, result.output
    assert f"agent> {MARKUP_REPLY}" in result.output
    assert "agent> [bold]Use [x] here[/bold] [/note]" in result.output
    assert brainstorming_runs()[0].status.value == "paused"


def test_detached_reply_with_markup_prints_literally(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    def script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text=MARKUP_REPLY)

    fake.scripts = script
    result = cli("brainstorming", "-d")
    assert result.exit_code == 0, result.output
    assert f"agent> {MARKUP_REPLY}" in result.output
    result = cli("brainstorming", "say", "more")
    assert result.exit_code == 0, result.output
    assert f"agent> {MARKUP_REPLY}" in result.output


def test_chat_continues_a_paused_brainstorming_with_its_last_reply(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    result = _chat(monkeypatch, "")
    assert result.exit_code == 0, result.output
    shown = result.output
    assert shown.index(f"agent> {FIRST_REPLY}") < shown.index("you>") < shown.index("Paused.")
    assert prompts(fake) == [SKILL]
    assert len(brainstorming_runs()) == 1


def test_chat_abort_at_the_prompt(
    fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    result = _chat(monkeypatch, "/abort\n")
    assert result.exit_code == 1, result.output
    assert brainstorming_runs()[0].status.value == "aborted"
    assert prompts(fake) == [SKILL]


# ---------------------------------------------------------------------- interactive


def _attach(
    monkeypatch: pytest.MonkeyPatch, status: str, extra: str = ""
) -> list[tuple[list[str], Path]]:
    calls: list[tuple[list[str], Path]] = []

    def attached(argv: list[str], cwd: Path) -> int:
        calls.append((argv, cwd))
        (cwd / design.DESIGN_FILE).parent.mkdir(exist_ok=True)
        (cwd / design.DESIGN_FILE).write_text(_summary(status) + extra)
        return 0

    monkeypatch.setattr(brainstorming_cli, "_has_tty", lambda: True)
    monkeypatch.setattr(installer, "cli_path", lambda: "/opt/bin/claude")
    monkeypatch.setattr(brainstorming_cli, "_attached", attached)
    return calls


def test_interactive_approves_and_commits_after_the_session(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    compose_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = _attach(monkeypatch, "approved")
    result = cli("brainstorming", "docs/idea.md", "--mode", "interactive")
    assert result.exit_code == 0, result.output
    where = worktree(compose_home, repo)
    assert calls == [(["/opt/bin/claude", "/consolidation-brainstorming docs/idea.md"], where)]
    assert design.is_recorded(where / design.DESIGN_FILE)
    summary = design.load(where / design.DESIGN_FILE)
    assert summary is not None and summary.revision == 1 and summary.approved_by
    assert "revision 1" in result.output
    with open_store() as (_, db):
        checks = store.select(db, Run, "workflow_id = ?", ("brainstorming-check",))
    assert [r.status.value for r in checks] == ["completed"]
    message = git.git(repo, "log", "-1", "--format=%s", "consolidation")
    assert message == f"consolidation: brainstorming run {checks[0].id}"
    assert fake.calls == []  # no model call


def test_interactive_approved_with_problems_keeps_a_draft(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    compose_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _attach(monkeypatch, "approved", extra="- **G-1** Count lines too.\n")
    result = cli("brainstorming", "--mode", "interactive")
    assert result.exit_code == 1, result.output
    assert "G-1 is a duplicate ID" in result.output
    summary = design.load(worktree(compose_home, repo) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "draft"
    committed = git.git(repo, "show", f"consolidation:{design.DESIGN_FILE}")
    assert "status: draft" in committed  # the commit carries no unrecorded approval


def test_interactive_unapproved_keeps_the_draft(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    compose_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _attach(monkeypatch, "draft")
    result = cli("brainstorming", "--mode", "interactive")
    assert result.exit_code == 1
    assert "not approved; the draft is kept" in result.output
    summary = design.load(worktree(compose_home, repo) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "draft"


def test_interactive_is_refused_while_a_brainstorming_is_paused(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert cli("brainstorming", "-d").exit_code == 0
    calls = _attach(monkeypatch, "approved")
    result = cli("brainstorming", "--mode", "interactive")
    assert result.exit_code == 1
    assert "active foundation run" in result.output
    assert calls == []


# ---------------------------------------------------------------------- status


def test_status_json(cli: Callable[..., Result], fake: FakeEngine, repo: Path) -> None:
    data = as_json(cli("brainstorming", "status", "--json"))
    assert {"summary", "active_run", "accounted"} <= set(data)
    assert data["active_run"] is None
    assert cli("brainstorming", "-d").exit_code == 0
    data = as_json(cli("brainstorming", "status", "--json"))
    assert data["active_run"]["id"] == brainstorming_runs()[0].id and data["turn"] == 1
    assert "Brainstorming: in progress" in cli("brainstorming", "status").output


def test_interactive_runs_in_copilot_when_it_is_the_default_engine(
    compose_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from compose.core.home import ensure_home
    from compose.engines.copilot import install as copilot_installer

    (compose_home / "config.yml").write_text("defaults: {engine: copilot}\n")
    monkeypatch.setattr(copilot_installer, "cli_path", lambda: "/opt/bin/copilot")
    program, argv = brainstorming_cli._conversation(ensure_home(), ["docs/"], skill=SKILL, extra=())
    assert program == "Copilot" and argv[:2] == ["/opt/bin/copilot", "-i"]
    assert argv[2].startswith("/consolidation-brainstorming docs/\n")


def test_interactive_without_a_terminal_points_to_chat_mode(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path
) -> None:
    result = cli("brainstorming", "--mode", "interactive")
    assert result.exit_code == 1
    assert "without one use compose brainstorming -d (chat mode)" in result.output


# ---------------------------------------------------------------------- the handoff

REVIEW = "consolidation-brainstorming-review"
HANDOFF = "That is everything.\n\n```compose-handoff\n```"


def _handoff_script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
    if task.text == SKILL:
        return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text=FIRST_REPLY)
    if task.text == REVIEW:
        return Script(final_text="REVIEW: READY\n- Reworded G-1\n")
    if task.text == "That's all":
        return Script(final_text=HANDOFF)
    return Script(final_text=f"Noted: {task.text}. Anything else?")


def _card(home: Home, repo: Path) -> dict[str, Any]:
    with open_store() as (_, db):
        found = store.select(db, Repo, "name = ?", (repo.name,))
        session = sessions.active_session(db, found[0], create=False)
        assert session is not None
        cards = [i for i in sessions.items(db, session.id) if i.kind is ItemKind.HANDOFF]
        return cards[-1].payload


def test_say_reaches_the_handoff_and_handoff_start_approves(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, compose_home: Path, home: Home
) -> None:
    fake.scripts = _handoff_script
    assert cli("brainstorming", "-d").exit_code == 0
    result = cli("brainstorming", "say", "That's all")
    assert result.exit_code == 0, result.output
    assert "Ready for Fidelity Consolidation?" in result.output
    assert "Reworded G-1" in result.output
    assert "compose brainstorming handoff start" in result.output
    refused = cli("brainstorming", "say", "Start it")  # a message never decides the handoff
    assert refused.exit_code == 1
    assert "waiting for the handoff decision" in refused.output

    result = cli("brainstorming", "handoff", "start")
    assert result.exit_code == 0, result.output
    assert "compose consolidation" in result.output
    assert brainstorming_runs()[0].status.value == "completed"
    workdir = worktree(compose_home, repo)
    summary = design.load(workdir / design.DESIGN_FILE)
    assert summary is not None
    assert (summary.status, summary.approved_by) == ("approved", answerer(workdir))
    decision = _card(home, repo)["decision"]
    assert (decision["choice"], decision["by"]) == ("start", answerer(workdir))


def test_handoff_keep_talking_waits_for_the_next_message(
    cli: Callable[..., Result], fake: FakeEngine, repo: Path, home: Home
) -> None:
    fake.scripts = _handoff_script
    assert cli("brainstorming", "-d").exit_code == 0
    assert cli("brainstorming", "say", "That's all").exit_code == 0
    data = as_json(cli("brainstorming", "handoff", "keep-talking", "--json"))
    assert data["status"] == "paused" and data["turn"] == 2
    assert _card(home, repo)["decision"]["choice"] == "keep_talking"
    result = cli("brainstorming", "say", "One more thing")
    assert result.exit_code == 0, result.output
    assert prompts(fake)[-1] == "One more thing"
    assert cli("brainstorming", "handoff", "start").exit_code == 1  # nothing waits for it now


def test_chat_asks_the_handoff_decision(
    fake: FakeEngine, repo: Path, compose_home: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake.scripts = _handoff_script
    result = _chat(monkeypatch, "That's all\ns\n")
    assert result.exit_code == 0, result.output
    assert "Ready for Fidelity Consolidation?" in result.output
    assert brainstorming_runs()[0].status.value == "completed"
    summary = design.load(worktree(compose_home, repo) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "approved"


def test_chat_leaves_the_handoff_for_later_on_an_empty_answer(
    fake: FakeEngine, repo: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake.scripts = _handoff_script
    result = _chat(monkeypatch, "That's all\n\n")
    assert result.exit_code == 0, result.output
    assert "compose brainstorming handoff start" in result.output
    assert brainstorming_runs()[0].status.value == "paused"


def test_interactive_on_a_repo_an_older_compose_left_revises_its_summary(
    cli: Callable[..., Result],
    fake: FakeEngine,
    repo: Path,
    compose_home: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The ``clarity`` branch, its worktree and ``.clarity/`` (with a recorded summary) are
    renamed before the session starts: it revises the summary rather than starting over,
    and nothing stays behind in ``.clarity/``."""
    old = legacy_repo(repo, compose_home / "worktrees")
    calls: list[Path] = []

    def attached(argv: list[str], cwd: Path) -> int:
        calls.append(cwd)
        assert not (cwd / ".clarity").exists()
        assert (cwd / design.NEXT_FILE).is_file()  # a revision of the recorded summary
        (cwd / design.NEXT_FILE).write_text(_summary("approved"))
        return 0

    monkeypatch.setattr(brainstorming_cli, "_has_tty", lambda: True)
    monkeypatch.setattr(installer, "cli_path", lambda: "/opt/bin/claude")
    monkeypatch.setattr(brainstorming_cli, "_attached", attached)
    result = cli("brainstorming", "--mode", "interactive")
    assert result.exit_code == 0, result.output
    where = worktree(compose_home, repo)
    assert calls == [where] and not old.exists()
    assert "revision 2" in result.output
    assert (where / ".consolidation/goal/problem.md").is_file()
    assert not (where / ".clarity").exists()
    assert not git.branch_exists(repo, "clarity")
