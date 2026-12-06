"""Fidelity Consolidation in the thread: which documents it is writing (updating, then changed or
added), the closing card, Retry of a failed run, and notes reaching the next consolidation turn."""

# ruff: noqa: F811  (fixtures imported from the session message tests)

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.ids import new_id
from compose.core.models import Repo, Run
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import FakeEngine, Script, edit
from compose.session import store as sessions
from compose.session.mapper import SessionSink
from compose.session.state import compute_state
from tests.unit.consolidation_helpers import skills
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api_access import as_, ok
from tests.unit.test_api_session_messages import (  # noqa: F401  (fixtures)
    admin,
    ana,
    client,
    issuer,
    items,
    post,
    repo,
    runs,
    session,
    until,
    wait,
)
from tests.unit.test_api_session_questions import answer, card_for

PRD = ".consolidation/product/prd.md"
PROBLEM = ".consolidation/goal/problem.md"


class Scripts:
    """The fake consolidation skills; ``drafted`` are the questions the draft raises, ``extra`` the
    documents it also writes, and ``fail_left`` the draft turns that fail first."""

    def __init__(self) -> None:
        self.drafted: list[dict[str, object]] | None = None
        self.extra: dict[str, str] = {}
        self.fail_left = 0

    def __call__(self, task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        args = task.args or ""
        if task.text == "consolidation" and args.endswith("draft") and self.fail_left:
            self.fail_left -= 1
            return Script(fail="the engine broke")
        script = skills(drafted=self.drafted)(task, cwd, options)
        if task.text == "consolidation" and args.endswith("draft"):
            for path, text in self.extra.items():
                script.actions += edit(path, text)
        return script


@pytest.fixture
def scripts() -> Scripts:
    return Scripts()


@pytest.fixture
def fake(scripts: Scripts) -> FakeEngine:
    return FakeEngine(scripts)


def fidelity(client: TestClient, who: dict[str, str], *statuses: str, **body: Any) -> str:
    run_id = str(ok(client.post("/repos/app/consolidation", json=body, headers=who), 202)["run_id"])
    wait(client, who, run_id, *statuses)
    return run_id


def chapter_documents(client: TestClient, who: dict[str, str]) -> list[dict[str, str]]:
    chapters = items(client, who, "chapter_started")
    fidelity_chapter = [c for c in chapters if c["payload"]["phase"] == "fidelity_consolidation"][
        -1
    ]
    return list(fidelity_chapter["payload"].get("documents") or [])


def by_path(documents: list[dict[str, str]]) -> dict[str, str]:
    return {d["path"]: d["state"] for d in documents}


def git(root: Path, *args: str) -> None:
    subprocess.run(["git", *args], cwd=root, check=True, capture_output=True)


# ------------------------------------------------------------------ the documents


def test_new_project_documents_marked_added(
    client: TestClient, admin: dict[str, str], ana: dict[str, str]
) -> None:
    fidelity(client, admin, "paused")  # the draft wrote the PRD, then asks Q-001
    assert by_path(chapter_documents(client, ana)) == {PRD: "added"}
    state = session(client, ana)["state"]
    assert state["starting_point"] == "new_project"
    assert by_path(state["documents"]) == {PRD: "added"}  # questions.yml is no document


def test_existing_project_changed_documents_marked_changed(
    client: TestClient,
    scripts: Scripts,
    admin: dict[str, str],
    ana: dict[str, str],
    git_repo: Path,
) -> None:
    published = git_repo / ".compose/memory/product/prd.md"
    published.parent.mkdir(parents=True)
    published.write_text("# PRD\nAs published.\n")
    git(git_repo, "add", "-A")
    git(git_repo, "commit", "-q", "-m", "published foundation")
    scripts.extra = {PROBLEM: "# Problem\n"}

    fidelity(client, admin, "paused")
    assert by_path(chapter_documents(client, ana)) == {PRD: "changed", PROBLEM: "added"}
    state = session(client, ana)["state"]
    assert state["starting_point"] == "existing_project"
    assert by_path(state["documents"]) == {PRD: "changed", PROBLEM: "added"}


def _consolidation_run(db: Database, root: Path) -> Run:
    repo = store.insert(db, Repo(id=new_id("repo"), name="demo", path=str(root)))
    return store.insert(
        db,
        Run(
            id=new_id("run"), repo_id=repo.id, workflow_id="consolidation", workflow_version="1.0.0"
        ),
    )


def test_documents_updating_while_written(db: Database, home: Home, tmp_path: Path) -> None:
    root = tmp_path / "checkout"
    (root / ".compose/memory/product").mkdir(parents=True)
    (root / ".compose/memory/product/prd.md").write_text("# PRD\n")
    run = _consolidation_run(db, root)
    sink = SessionSink(db, home)
    worktree = tmp_path / "worktree"

    def write(path: str, tool: str = "Write") -> None:
        call = {"kind": "tool_call", "call_id": "c", "name": tool, "input": {"file_path": path}}
        sink({"type": "engine_event", "run_id": run.id, "exec_id": "ex1", "event": call})

    sink({"type": "run_started", "run_id": run.id})
    sink({"type": "step_started", "run_id": run.id, "exec_id": "ex1", "step_id": "draft"})
    write(str(worktree / PRD))  # an engine writes absolute paths
    write(PROBLEM, tool="Edit")
    write(".consolidation/questions.yml")  # not a document
    write(".consolidation/design-summary.md")  # compose's own
    write("src/app.py")  # not a consolidation document
    repo = store.select(db, Repo)[0]
    active = sessions.active_session(db, repo, create=False)
    assert active is not None
    state = compute_state(db, home, repo, active)
    assert state["documents"] == [
        {"path": PRD, "state": "updating"},
        {"path": PROBLEM, "state": "updating"},
    ]

    sink({"type": "step_finished", "run_id": run.id, "exec_id": "ex1", "status": "completed"})
    state = compute_state(db, home, repo, active)
    assert by_path(state["documents"]) == {PRD: "changed", PROBLEM: "added"}
    write(PROBLEM)  # a later step writes it again: updating, then added once more
    assert by_path(compute_state(db, home, repo, active)["documents"])[PROBLEM] == "updating"


# ------------------------------------------------------------------ the closing card


def test_closing_card_lists_documents_and_verdict(
    client: TestClient, scripts: Scripts, admin: dict[str, str], ana: dict[str, str]
) -> None:
    scripts.drafted = []  # nothing to ask: validate passes
    run_id = fidelity(client, admin, "completed", mode="auto")
    closing = until(lambda: items(client, ana, "closing"))
    assert len(closing) == 1 and closing[0]["run_id"] == run_id
    assert closing[0]["payload"] == {
        "documents": [{"path": PRD, "change": "added"}],
        "verdict": "PASS",
        "next_step": "merge",
    }


def test_closing_card_after_a_failing_verdict_says_fix(
    client: TestClient, admin: dict[str, str], ana: dict[str, str]
) -> None:
    fidelity(client, admin, "completed", mode="auto")  # Q-001 left unanswered: FAIL
    closing = until(lambda: items(client, ana, "closing"))
    assert closing[0]["payload"]["verdict"] == "FAIL"
    assert closing[0]["payload"]["next_step"] == "fix"


def test_failed_consolidation_posts_retry_and_retry_resumes_same_run(
    client: TestClient, scripts: Scripts, admin: dict[str, str], ana: dict[str, str]
) -> None:
    scripts.fail_left = 1
    run_id = fidelity(client, admin, "failed", mode="auto")
    status = until(lambda: items(client, ana, "run_status"))[-1]
    assert status["run_id"] == run_id
    assert status["payload"]["state"] == "failed"
    assert status["payload"]["error"] and status["payload"]["retry"] is True
    assert items(client, ana, "closing") == []

    retried = ok(client.post(f"/repos/app/session/retry/{run_id}", headers=ana), 202)
    assert retried["id"] == run_id
    wait(client, ana, run_id, "completed")
    assert [r.id for r in runs(client, "consolidation")] == [run_id]  # the same run, rerun
    assert until(lambda: items(client, ana, "closing"))[0]["run_id"] == run_id
    # a run that is no longer failed cannot be retried; an unknown one is not found
    again = client.post(f"/repos/app/session/retry/{run_id}", headers=ana)
    assert again.status_code == 409
    assert client.post("/repos/app/session/retry/run_nope", headers=ana).status_code == 404


def test_retry_needs_a_member(
    client: TestClient, issuer: FakeIssuer, repo: str, ana: dict[str, str]
) -> None:
    stranger = as_(issuer, "zed")
    assert client.post("/repos/app/session/retry/run_x", headers=stranger).status_code == 403


# ------------------------------------------------------------------ notes


def test_note_while_paused_reaches_next_consolidation_prompt(
    client: TestClient, fake: FakeEngine, admin: dict[str, str], ana: dict[str, str]
) -> None:
    run_id = fidelity(client, admin, "paused")
    post(client, ana, "Roles: admin and viewer")
    wait(client, ana, run_id, "paused")
    ok(answer(client, ana, card_for(client, ana, "Q-001"), other="3"))
    until(lambda: card_for(client, ana, "Q-002"))  # apply ran and raised its review question

    applied = [task for task, _, _ in fake.calls if (task.args or "").startswith("apply")]
    assert len(applied) == 1
    args = applied[0].args or ""
    assert "Roles: admin and viewer" in args and "Ana" in args
    assert "never an answer" in args

    ok(answer(client, ana, card_for(client, ana, "Q-002"), other="confirm"))
    until(lambda: len([t for t, _, _ in fake.calls if (t.args or "").startswith("apply")]) == 2)
    later = [task for task, _, _ in fake.calls if (task.args or "").startswith("apply")][-1]
    assert later.args == "apply"  # a note goes to the turn after it, once
