"""The brainstorm routes, over fake-engine runs executing in the server."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from typing import Any

import pytest
from fastapi.testclient import TestClient

from compose.api.app import Server, create_app
from compose.clarity import design
from compose.clarity import sessions as brainstorm_sessions
from compose.core import locks, store
from compose.core.config import load_config
from compose.core.db import open_database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import Act, FakeEngine, Script, edit
from compose.engines.registry import EngineRegistry
from compose.runner.state import RunFiles
from tests.unit.clarity_helpers import skills

SKILL = "clarity-brainstorm"
FIRST_REPLY = "What should it store?"
NONE_WAITING = {"detail": "No brainstorm is waiting for a message"}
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
CLARITY = skills()


def _script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
    if task.text == SKILL:
        draft = SUMMARY.replace("{status}", "draft")
        return Script(edit(design.DESIGN_FILE, draft), final_text=FIRST_REPLY)
    if task.text.startswith("clarity"):
        return CLARITY(task, cwd, options)
    if task.text == "slow":
        return Script([Act(say="thinking"), Act(sleep=30), Act(say="never")])
    if task.text.startswith("m") and task.text[1:2].isdigit():  # concurrent messages
        return Script([Act(sleep=0.2)], final_text=f"Noted: {task.text}.")
    if task.text == "approve":
        approved = SUMMARY.replace("{status}", "approved")
        return Script(edit(design.DESIGN_FILE, approved), final_text="Done.")
    return Script(final_text=f"Noted: {task.text}.")


@pytest.fixture
def fake(compose_home: Path) -> FakeEngine:
    (compose_home / "config.yml").write_text("defaults: {engine: fake}\n")
    return FakeEngine(_script)


@pytest.fixture
def client(home: Home, fake: FakeEngine) -> Iterator[TestClient]:
    app = create_app(home, engines=EngineRegistry({"fake": fake}))
    with TestClient(app) as c:
        yield c


@pytest.fixture
def repo(client: TestClient, git_repo: Path) -> str:
    response = client.post("/repos", json={"path": str(git_repo), "name": "app"})
    assert response.status_code == 201, response.text
    return "app"


def ok(response: Any, status: int = 200) -> Any:
    assert response.status_code == status, response.text
    return response.json()


def wait(client: TestClient, run_id: str, *statuses: str, timeout: float = 20) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while True:
        detail: dict[str, Any] = ok(client.get(f"/runs/{run_id}"))
        if detail["status"] in statuses:
            return detail
        assert time.monotonic() < deadline, detail
        time.sleep(0.05)


def wait_turn(client: TestClient, run_id: str, turn: int, timeout: float = 20) -> dict[str, Any]:
    """Wait until the run is paused for the message after ``turn``."""
    deadline = time.monotonic() + timeout
    while True:
        detail = wait(client, run_id, "paused", "failed", "completed", timeout=timeout)
        waiting = detail["waiting"] or {}
        if waiting.get("kind") == "message" and waiting.get("turn") == turn:
            return detail
        assert detail["status"] != "completed", detail
        assert detail["status"] != "failed", detail.get("error")
        assert time.monotonic() < deadline, detail
        time.sleep(0.05)


def said(client: TestClient, repo: str) -> list[tuple[int, str, str | None, str]]:
    return [
        (m["turn"], m["from"], m.get("by"), m["text"])
        for m in ok(client.get(f"/repos/{repo}/brainstorm/messages"))
    ]


def fail_next_message(fake: FakeEngine) -> None:
    """The next person's turn fails once."""
    armed = [True]

    def script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text != SKILL and armed[0]:
            armed[0] = False
            return Script(fail="engine crashed")
        return _script(task, cwd, options)

    fake.scripts = script


def failed_brainstorm(client: TestClient, repo: str, fake: FakeEngine) -> str:
    """A brainstorm whose turn 2 ("Postgres") failed."""
    fail_next_message(fake)
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    message = {"message": "Postgres", "by": "Rui"}
    assert ok(client.post(f"/repos/{repo}/brainstorm/messages", json=message), 202)["turn"] == 2
    wait(client, run_id, "failed")
    return str(run_id)


def test_start_then_message_then_conversation(
    client: TestClient, repo: str, fake: FakeEngine
) -> None:
    assert ok(client.get(f"/repos/{repo}/brainstorm/messages")) == []
    brief = ok(client.post(f"/repos/{repo}/brainstorm", json={"sources": ["docs/idea.md"]}), 202)
    assert brief["workflow_id"] == "brainstorm" and brief["warnings"] == []
    run_id = brief["run_id"]
    detail = wait_turn(client, run_id, 1)
    assert detail["waiting"]["reply"] == FIRST_REPLY
    assert detail["inputs"]["sources"] == "docs/idea.md"
    assert fake.calls[0][0].args == "docs/idea.md"

    status = ok(client.get(f"/repos/{repo}/brainstorm"))
    assert status["active_run"]["id"] == run_id and status["turn"] == 1

    sent = ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages", json={"message": "Postgres", "by": "Rui"}
        ),
        202,
    )
    assert sent == {"run_id": run_id, "turn": 2}
    wait_turn(client, run_id, 2)
    assert said(client, repo) == [
        (1, "agent", None, FIRST_REPLY),
        (2, "person", "Rui", "Postgres"),
        (2, "agent", None, "Noted: Postgres."),
    ]


def test_start_with_a_message_opens_or_continues(
    client: TestClient, repo: str, fake: FakeEngine
) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={"message": "A word counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)
    assert (fake.calls[0][0].args or "").strip() == "A word counter"
    assert ok(client.get(f"/runs/{run_id}"))["inputs"]["opening"] == "A word counter"

    again = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)  # waits: nothing to run
    assert again["run_id"] == run_id and again["status"] == "paused"
    body = {"message": "Postgres", "by": "Rui"}
    assert ok(client.post(f"/repos/{repo}/brainstorm", json=body), 202)["run_id"] == run_id
    wait_turn(client, run_id, 2)
    conversation = said(client, repo)
    assert conversation[0][:2] == (1, "person") and conversation[0][3] == "A word counter"
    assert conversation[0][2]  # credited to the run's starter
    assert conversation[1] == (1, "agent", None, FIRST_REPLY)
    assert conversation[2] == (2, "person", "Rui", "Postgres")
    assert len(fake.calls) == 2


def test_new_brainstorm_is_credited_to_by(client: TestClient, repo: str) -> None:
    body = {"message": "A word counter", "by": "Ana"}
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json=body), 202)["run_id"]
    wait_turn(client, run_id, 1)
    assert said(client, repo)[0] == (1, "person", "Ana", "A word counter")


def test_message_while_running_is_409(client: TestClient, repo: str) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    ok(
        client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "slow", "by": "Rui"}),
        202,
    )
    wait(client, run_id, "running")
    busy = client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "x", "by": "Rui"})
    assert busy.status_code == 409 and busy.json() == NONE_WAITING
    ok(client.post(f"/runs/{run_id}/abort"))
    wait(client, run_id, "aborted")


def test_message_with_no_brainstorm_is_409(client: TestClient, repo: str) -> None:
    sent = client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "x", "by": "Rui"})
    assert sent.status_code == 409 and sent.json() == NONE_WAITING


def test_blank_message_is_422(client: TestClient, repo: str) -> None:
    for body in (
        {"message": "  ", "by": "Rui"},
        {"message": "", "by": "Rui"},
        {"message": "Postgres", "by": " "},
        {"message": "Postgres"},
    ):
        sent = client.post(f"/repos/{repo}/brainstorm/messages", json=body)
        assert sent.status_code == 422, body
    assert client.post(f"/repos/{repo}/brainstorm", json={"message": " "}).status_code == 422
    interactive = client.post(f"/repos/{repo}/brainstorm", json={"mode": "interactive"})
    assert interactive.status_code == 422


def test_unknown_field_in_a_message_is_422(client: TestClient, repo: str) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    body = {"message": "Postgres", "by": "Rui", "resume": True}
    sent = client.post(f"/repos/{repo}/brainstorm/messages", json=body)
    assert sent.status_code == 422, sent.text
    assert "resume" in sent.text
    assert len(said(client, repo)) == 1  # nothing sent


def test_concurrent_messages_each_take_their_own_turn(client: TestClient, repo: str) -> None:
    """Two messages posted at once: each one accepted starts its own turn; none is lost."""
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    turn, accepted = 1, []
    for i in range(10):
        with ThreadPoolExecutor(2) as pool:
            posts = [
                pool.submit(
                    client.post,
                    f"/repos/{repo}/brainstorm/messages",
                    json={"message": f"m{i}{who}", "by": who},
                )
                for who in "AB"
            ]
            responses = [(f"m{i}{who}", p.result()) for who, p in zip("AB", posts, strict=True)]
        for text, response in responses:
            if response.status_code == 202:
                accepted.append((response.json()["turn"], text))
            else:
                assert (response.status_code, response.json()) == (409, NONE_WAITING)
        turn = max(t for t, _ in accepted)
        wait_turn(client, run_id, turn)
    persons = [(m[0], m[3]) for m in said(client, repo) if m[1] == "person"]
    assert persons == sorted(accepted)
    assert [t for t, _ in persons] == list(range(2, turn + 1))
    assert ok(client.get("/health"))["active_runs"] == []


def test_start_while_clarity_paused_is_409(client: TestClient, repo: str) -> None:
    clarity = ok(client.post(f"/repos/{repo}/clarity", json={}), 202)["run_id"]
    wait(client, clarity, "paused")
    refused = client.post(f"/repos/{repo}/brainstorm", json={})
    assert refused.status_code == 409
    assert "already has an active foundation run" in refused.json()["detail"]
    sent = client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "x", "by": "Rui"})
    assert sent.status_code == 409 and sent.json() == NONE_WAITING


def test_start_resumes_a_failed_brainstorm(client: TestClient, repo: str, fake: FakeEngine) -> None:
    run_id = failed_brainstorm(client, repo, fake)
    brief = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)
    assert brief["run_id"] == run_id
    wait_turn(client, run_id, 2)
    assert said(client, repo)[-1] == (2, "agent", None, "Noted: Postgres.")
    prompts = [task.text for task, _, _ in fake.calls]
    assert prompts == [SKILL, "Postgres", "Postgres"]


def test_message_to_a_failed_brainstorm_is_queued(
    client: TestClient, repo: str, fake: FakeEngine
) -> None:
    run_id = failed_brainstorm(client, repo, fake)
    sent = ok(
        client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "Small", "by": "Ana"}),
        202,
    )
    assert sent == {"run_id": run_id, "turn": 3}
    wait_turn(client, run_id, 3)
    assert said(client, repo) == [
        (1, "agent", None, FIRST_REPLY),
        (2, "person", "Rui", "Postgres"),
        (2, "agent", None, "Noted: Postgres."),
        (3, "person", "Ana", "Small"),
        (3, "agent", None, "Noted: Small."),
    ]


def test_start_with_a_message_on_a_failed_brainstorm_queues_it(
    client: TestClient, repo: str, fake: FakeEngine
) -> None:
    run_id = failed_brainstorm(client, repo, fake)
    body = {"message": "Small", "by": "Ana"}
    assert ok(client.post(f"/repos/{repo}/brainstorm", json=body), 202)["run_id"] == run_id
    wait_turn(client, run_id, 3)
    assert said(client, repo)[-2:] == [
        (3, "person", "Ana", "Small"),
        (3, "agent", None, "Noted: Small."),
    ]


def test_messages_show_the_latest_brainstorm(client: TestClient, repo: str) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    body = {"message": "approve", "by": "Rui"}
    ok(client.post(f"/repos/{repo}/brainstorm/messages", json=body), 202)
    wait(client, run_id, "completed")
    assert said(client, repo)[-1] == (2, "agent", None, "Done.")
    status = ok(client.get(f"/repos/{repo}/brainstorm"))
    assert status["summary"]["status"] == "approved" and status["active_run"] is None


def test_openapi_lists_brainstorm_routes(client: TestClient) -> None:
    paths = ok(client.get("/openapi.json"))["paths"]
    assert set(paths["/repos/{repo}/brainstorm"]) == {"get", "post"}
    assert set(paths["/repos/{repo}/brainstorm/reset"]) == {"post"}
    assert set(paths["/repos/{repo}/brainstorm/restore"]) == {"post"}
    assert set(paths["/repos/{repo}/brainstorm/messages"]) == {"get", "post"}
    schemas = ok(client.get("/openapi.json"))["components"]["schemas"]
    assert {"StartBrainstorm", "ResetBrainstorm", "RestoreBrainstorm", "BrainstormMessage"} <= set(
        schemas
    )


def test_reset_starts_clean_brainstorm_and_keeps_previous_runs(
    client: TestClient,
    repo: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    previous_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, previous_id, 1)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    assert working.exists() and not design.is_approved(working)
    ok(client.post(f"/runs/{previous_id}/abort"))
    wait(client, previous_id, "aborted")
    home = client.app.state.server.home  # type: ignore[attr-defined]

    reset_results: list[tuple[bool, bool]] = []
    reset = design.reset_working_summary

    def observe_reset(workdir: Path) -> bool:
        result = reset(workdir)
        reset_results.append((result, working.exists()))
        return result

    monkeypatch.setattr(design, "reset_working_summary", observe_reset)
    brief = ok(client.post(f"/repos/{repo}/brainstorm/reset", json={"then_clarity": True}), 202)
    assert brief["workflow_id"] == "brainstorm" and brief["run_id"] != previous_id
    inputs = ok(client.get(f"/runs/{brief['run_id']}"))["inputs"]
    assert inputs["opening"] == inputs["sources"] == ""
    assert inputs["then_clarity"] is True
    assert reset_results == [(True, False)]
    assert (home.run_dir(previous_id) / "working-summary.json").is_file()

    db = client.app.state.server.db  # type: ignore[attr-defined]
    assert store.get(db, Run, previous_id).status is RunStatus.ABORTED  # type: ignore[union-attr]
    from compose.access import audit

    rows = audit.query(db, repo_ids=None, action="reset_brainstorm")
    assert len(rows) == 1 and rows[0].run_id == brief["run_id"]


def test_reset_refuses_active_foundation_without_touching_summary(
    client: TestClient, repo: str
) -> None:
    run_id = ok(client.post(f"/repos/{repo}/clarity", json={}), 202)["run_id"]
    wait(client, run_id, "paused")
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    working.write_text(SUMMARY.replace("{status}", "draft"))
    before = working.read_bytes()

    refused = client.post(f"/repos/{repo}/brainstorm/reset", json={})
    assert refused.status_code == 409
    assert working.read_bytes() == before


def test_reset_reserves_foundation_lock_before_deleting_summary(
    client: TestClient,
    repo: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from compose.runner.errors import RunError
    from compose.runner.runner import Runner

    previous_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, previous_id, 1)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    assert working.exists() and not design.is_approved(working)
    ok(client.post(f"/runs/{previous_id}/abort"))
    wait(client, previous_id, "aborted")

    original = Runner.create_run
    competitor_blocked: list[bool] = []
    raced = False

    def race_create_run(
        runner: Runner,
        target: Repo,
        workflow: Any,
        inputs: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> Run:
        nonlocal raced
        if not raced and workflow == "brainstorm" and (inputs or {}).get("opening") == "":
            raced = True
            try:
                contender = original(
                    runner, target, workflow, {**(inputs or {}), "opening": "concurrent"}
                )
            except RunError:
                competitor_blocked.append(True)
            else:
                competing_lock = locks.acquire(
                    runner.db, locks.repo_lock_key(target.id), run_id=contender.id
                )
                try:
                    return original(runner, target, workflow, inputs, **kwargs)
                finally:
                    competing_lock.release()
        return original(runner, target, workflow, inputs, **kwargs)

    monkeypatch.setattr(Runner, "create_run", race_create_run)
    reset = client.post(f"/repos/{repo}/brainstorm/reset", json={})

    assert reset.status_code == 202
    assert competitor_blocked == [True]
    assert not working.exists()


def test_restore_branches_from_selected_run_and_exposes_lineage(
    client: TestClient, repo: str
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "approve", "by": "Rui"},
        ),
        202,
    )
    wait(client, source_id, "completed")
    server = client.app.state.server  # type: ignore[attr-defined]
    source = store.get(server.db, Run, source_id)
    assert source is not None
    source.inputs["then_clarity"] = True
    store.update(server.db, source)

    first = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    first_id = first["run_id"]
    assert first_id != source_id
    assert first["warnings"] == []
    assert ok(client.get(f"/runs/{first_id}"))["inputs"]["then_clarity"] is True
    assert wait_turn(client, first_id, 2)["status"] == "paused"

    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "small", "by": "Ana"},
        ),
        202,
    )
    wait_turn(client, first_id, 3)
    chain = said(client, repo)
    assert [message[3] for message in chain] == [
        FIRST_REPLY,
        "approve",
        "Done.",
        "small",
        "Noted: small.",
    ]

    ok(client.post(f"/runs/{first_id}/abort"))
    wait(client, first_id, "aborted")
    second = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert second["run_id"] != first_id
    db = client.app.state.server.db  # type: ignore[attr-defined]
    assert store.get(db, Run, first_id).restored_from_run_id == source_id  # type: ignore[union-attr]
    assert (
        store.get(db, Run, second["run_id"]).restored_from_run_id == source_id  # type: ignore[union-attr]
    )


def test_fresh_brainstorm_archives_and_clears_previous_unapproved_draft(
    client: TestClient, repo: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    previous_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, previous_id, 1)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    workdir = home.worktrees / repo / "clarity"
    working = workdir / design.DESIGN_FILE
    previous_draft = working.read_bytes()
    ok(client.post(f"/runs/{previous_id}/abort"))
    wait(client, previous_id, "aborted")

    prepared_from: list[bool] = []
    prepare = design.prepare

    def observe_prepare(workdir: Path) -> Path:
        prepared_from.append(working.exists())
        return prepare(workdir)

    monkeypatch.setattr(design, "prepare", observe_prepare)
    fresh_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    assert fresh_id != previous_id
    assert (home.run_dir(previous_id) / "working-summary.json").is_file()
    assert not working.exists()
    wait_turn(client, fresh_id, 1)
    assert working.exists()
    assert prepared_from == [False]
    assert (home.run_dir(previous_id) / "working-summary.json").read_text()
    assert previous_draft


def test_restore_applies_saved_draft_when_approved_base_matches(
    client: TestClient, repo: str
) -> None:
    source_id = ok(
        client.post(
            f"/repos/{repo}/brainstorm",
            json={"then_clarity": True},
        ),
        202,
    )["run_id"]
    wait_turn(client, source_id, 1)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    saved_draft = working.read_bytes()
    ok(client.post(f"/runs/{source_id}/abort"))
    wait(client, source_id, "aborted")

    current_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, current_id, 1)
    ok(client.post(f"/runs/{current_id}/abort"))
    wait(client, current_id, "aborted")
    working.write_text(SUMMARY.replace("{status}", "draft").replace("Count words.", "Count pages."))

    restored = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert restored["warnings"] == []
    assert working.read_bytes() == saved_draft
    assert ok(client.get(f"/runs/{restored['run_id']}"))["inputs"]["then_clarity"] is True
    assert wait_turn(client, restored["run_id"], 1)["status"] == "paused"


def test_restore_no_draft_snapshot_does_not_reuse_current_session_draft(
    client: TestClient, repo: str
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "approve", "by": "Rui"},
        ),
        202,
    )
    wait(client, source_id, "completed")

    current_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, current_id, 1)
    ok(client.post(f"/runs/{current_id}/abort"))
    wait(client, current_id, "aborted")
    home = client.app.state.server.home  # type: ignore[attr-defined]
    workdir = home.worktrees / repo / "clarity"
    current_draft = design.working_path(workdir)
    current_draft.write_text(current_draft.read_text() + "\n# Current session only\n")

    restored = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert restored["warnings"] == []
    assert b"Current session only" not in design.working_path(workdir).read_bytes()


def test_restore_without_snapshot_warns_and_preserves_approved_summary(
    client: TestClient, repo: str
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "approve", "by": "Rui"},
        ),
        202,
    )
    wait(client, source_id, "completed")

    home = client.app.state.server.home  # type: ignore[attr-defined]
    server = client.app.state.server  # type: ignore[attr-defined]
    source = store.get(server.db, Run, source_id)
    assert source is not None
    target = store.get(server.db, Repo, source.repo_id)
    assert target is not None
    current = server.runner().create_run(target, "brainstorm", source.inputs)
    current.status = RunStatus.ABORTED
    store.update(server.db, current)
    (home.run_dir(source_id) / "working-summary.json").unlink(missing_ok=True)
    approved = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    before = approved.read_bytes()

    restored = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert any(
        "draft" in warning.lower() and "restor" in warning.lower()
        for warning in restored["warnings"]
    )
    assert design.is_approved(approved)
    assert approved.read_bytes() == before
    assert wait_turn(client, restored["run_id"], 2)["status"] == "paused"


def test_restore_falls_back_to_saved_transcript_when_engine_cannot_resume(
    client: TestClient, repo: str, fake: FakeEngine
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "Postgres", "by": "Rui"},
        ),
        202,
    )
    wait_turn(client, source_id, 2)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    state = RunFiles(home.run_dir(source_id)).read_state()
    state.conversations["talk"]["session_id"] = None
    RunFiles(home.run_dir(source_id)).write_state(state)
    ok(client.post(f"/runs/{source_id}/abort"))
    wait(client, source_id, "aborted")
    fake.resumes_sessions = False

    restored = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert any("transcript" in warning.lower() for warning in restored["warnings"])
    branch_id = restored["run_id"]
    assert wait_turn(client, branch_id, 2)["status"] == "paused"
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "continue", "by": "Ana"},
        ),
        202,
    )
    wait_turn(client, branch_id, 3)
    task, _, options = fake.calls[-1]
    assert options.resume_session is None
    assert "Postgres" in task.text
    assert "continue" in task.text
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "again", "by": "Ana"},
        ),
        202,
    )
    wait_turn(client, branch_id, 4)
    assert "Postgres" in fake.calls[-1][0].text
    assert "continue" in fake.calls[-1][0].text
    assert "again" in fake.calls[-1][0].text


def test_restore_stale_draft_warns_without_rolling_back_approved_summary(
    client: TestClient, repo: str
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorm/messages",
            json={"message": "approve", "by": "Rui"},
        ),
        202,
    )
    wait(client, source_id, "completed")

    branch = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    branch_id = branch["run_id"]
    wait_turn(client, branch_id, 2)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    workdir = home.worktrees / repo / "clarity"
    branch_draft = design.working_path(workdir)
    branch_draft.write_text(branch_draft.read_text() + "\n# Uncommitted branch text\n")
    ok(client.post(f"/runs/{branch_id}/abort"))
    wait(client, branch_id, "aborted")

    fresh_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, fresh_id, 1)
    ok(client.post(f"/runs/{fresh_id}/abort"))
    wait(client, fresh_id, "aborted")

    approved = workdir / design.DESIGN_FILE
    valid_restore = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": branch_id}),
        202,
    )
    assert valid_restore["warnings"] == []
    assert b"Uncommitted branch text" in design.working_path(workdir).read_bytes()
    valid_run_id = valid_restore["run_id"]
    wait_turn(client, valid_run_id, 2)
    ok(client.post(f"/runs/{valid_run_id}/abort"))
    wait(client, valid_run_id, "aborted")

    changed_approved = approved.read_bytes().replace(b"Count words.", b"Count tokens.")
    approved.write_bytes(changed_approved)
    restored = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": branch_id}),
        202,
    )

    assert any(
        "draft" in warning.lower() and "restor" in warning.lower()
        for warning in restored["warnings"]
    )
    assert approved.read_bytes() == changed_approved
    assert b"Uncommitted branch text" not in design.working_path(workdir).read_bytes()


def test_failed_restore_leaves_draft_unchanged_and_can_retry(
    client: TestClient, repo: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from compose.runner.errors import RunError

    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(client.post(f"/runs/{source_id}/abort"))
    wait(client, source_id, "aborted")
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    before = working.read_bytes()
    original = brainstorm_sessions.restore_working_summary

    def fail_restore(run_dir: Path, workdir: Path) -> str:
        working.write_text("partial restore")
        raise RunError("restore failed")

    monkeypatch.setattr(brainstorm_sessions, "restore_working_summary", fail_restore)
    failed = client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id})
    assert failed.status_code == 409
    assert working.read_bytes() == before

    monkeypatch.setattr(brainstorm_sessions, "restore_working_summary", original)
    retried = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert retried["run_id"]


def test_restore_lock_conflict_leaves_working_summary_unchanged_and_can_retry(
    client: TestClient, repo: str
) -> None:
    source_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, source_id, 1)
    ok(client.post(f"/runs/{source_id}/abort"))
    wait(client, source_id, "aborted")

    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    before = working.read_bytes()
    server = client.app.state.server  # type: ignore[attr-defined]
    found = store.get(server.db, Repo, store.get(server.db, Run, source_id).repo_id)  # type: ignore[union-attr]
    assert found is not None
    reservation = locks.acquire(server.db, locks.repo_lock_key(found.id))
    try:
        refused = client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id})
        assert refused.status_code == 409
        assert working.read_bytes() == before
    finally:
        reservation.release()

    retried = ok(
        client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": source_id}),
        202,
    )
    assert retried["run_id"]


def test_competing_foundation_start_cannot_race_reset_preflight(
    client: TestClient,
    repo: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from compose.runner.runner import Runner

    previous_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, previous_id, 1)
    home = client.app.state.server.home  # type: ignore[attr-defined]
    working = home.worktrees / repo / "clarity" / design.DESIGN_FILE
    assert working.exists() and not design.is_approved(working)
    ok(client.post(f"/runs/{previous_id}/abort"))
    wait(client, previous_id, "aborted")
    before = working.read_bytes()

    checked = Event()
    continue_start = Event()
    original = Runner._check_no_repo_run
    paused = False
    server = client.app.state.server  # type: ignore[attr-defined]
    previous = store.get(server.db, Run, previous_id)
    target = store.get(server.db, Repo, previous.repo_id) if previous is not None else None
    assert target is not None and previous is not None
    runner = server.runner()

    def pause_after_preflight(
        runner: Runner, target: Repo, *, repo_lock: locks.Lock | None = None
    ) -> None:
        nonlocal paused
        original(runner, target, repo_lock=repo_lock)
        if not paused:
            paused = True
            checked.set()
            assert continue_start.wait(10)

    monkeypatch.setattr(Runner, "_check_no_repo_run", pause_after_preflight)
    with ThreadPoolExecutor(max_workers=1) as pool:
        competing_start = pool.submit(
            runner.create_run, target, "brainstorm", dict(previous.inputs, opening="concurrent")
        )
        try:
            assert checked.wait(10)
            reset = client.post(f"/repos/{repo}/brainstorm/reset", json={})
            assert reset.status_code == 409
            assert working.read_bytes() == before
        finally:
            continue_start.set()
        competing = competing_start.result(timeout=30)

    assert competing.status is RunStatus.CREATED


def test_restore_accepts_only_terminal_brainstorm_roots(client: TestClient, repo: str) -> None:
    active = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, active, 1)
    not_terminal = client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": active})
    assert not_terminal.status_code == 409
    unknown = client.post(f"/repos/{repo}/brainstorm/restore", json={"run_id": "missing-run"})
    assert unknown.status_code == 404
    assert (
        client.post(
            f"/repos/{repo}/brainstorm/restore",
            json={"run_id": active, "then_clarity": True},
        ).status_code
        == 422
    )


async def test_settle_stops_when_another_task_takes_the_run(home: Home, fake: FakeEngine) -> None:
    """A request waiting for a paused run's task to return stops waiting as soon as another
    request's task has taken the run: it doesn't wait out a whole turn."""
    db = open_database(home)
    repo = Repo(id="repo_1", name="r", path=str(home.root), default_branch="main")
    store.insert(db, repo)
    run = Run(
        id="run_1",
        repo_id=repo.id,
        workflow_id="brainstorm",
        workflow_version="1.0.0",
        status=RunStatus.PAUSED,
    )
    store.insert(db, run)
    server = Server(home, db, EngineRegistry({"fake": fake}), load_config(home))
    settling = asyncio.create_task(asyncio.sleep(30))  # a paused run's task, still returning
    server.tasks[run.id] = settling
    waiter = asyncio.create_task(server.settle(run.id))
    await asyncio.sleep(0.05)
    assert not waiter.done()
    server.tasks[run.id] = asyncio.create_task(asyncio.sleep(30))  # another request's launch
    started = time.monotonic()
    await asyncio.wait_for(waiter, timeout=2)
    assert time.monotonic() - started < 1
    for task in (settling, server.tasks[run.id]):
        task.cancel()


# ---------------------------------------------------------- then clarity


def clarity_runs(client: TestClient) -> list[dict[str, Any]]:
    return [
        r for r in ok(client.get("/runs", params={"repo": "app"})) if r["workflow_id"] == "clarity"
    ]


def approve(client: TestClient, repo: str, run_id: str, by: str = "Rui") -> None:
    wait_turn(client, run_id, 1)
    ok(
        client.post(f"/repos/{repo}/brainstorm/messages", json={"message": "approve", "by": by}),
        202,
    )
    wait(client, run_id, "completed")


def wait_clarity(client: TestClient, timeout: float = 20) -> dict[str, Any]:
    deadline = time.monotonic() + timeout
    while not clarity_runs(client):
        assert time.monotonic() < deadline, "no clarity run started"
        time.sleep(0.05)
    return clarity_runs(client)[0]


def test_then_clarity_starts_clarity_once_approved(client: TestClient, repo: str) -> None:
    body = {"message": "A word counter", "then_clarity": True, "clarity_mode": "auto"}
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json=body), 202)["run_id"]
    wait_turn(client, run_id, 1)
    inputs = ok(client.get(f"/runs/{run_id}"))["inputs"]
    assert (inputs["then_clarity"], inputs["clarity_mode"]) == (True, "auto")
    assert ok(client.get(f"/repos/{repo}/brainstorm"))["then_clarity"] is True
    assert clarity_runs(client) == []

    approve(client, repo, run_id)
    started = wait_clarity(client)
    detail = ok(client.get(f"/runs/{started['id']}"))
    assert detail["inputs"]["mode"] == "auto"
    db = client.app.state.server.db  # type: ignore[attr-defined]
    assert store.get(db, Run, started["id"]).started_by == "Rui"  # type: ignore[union-attr]
    from compose.access import audit

    rows = audit.query(db, repo_ids=None, action="start_clarity")
    assert [(r.run_id, r.detail) for r in rows] == [
        (started["id"], {"mode": "auto", "after_brainstorm": run_id})
    ]
    message = audit.query(db, repo_ids=None, action="brainstorm_message")[0]
    assert (rows[0].actor_id, rows[0].actor_name) == (message.actor_id, message.actor_name)


def test_without_then_clarity_nothing_follows(client: TestClient, repo: str) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={}), 202)["run_id"]
    wait_turn(client, run_id, 1)
    status = ok(client.get(f"/repos/{repo}/brainstorm"))
    assert status["then_clarity"] is False
    assert ok(client.get(f"/runs/{run_id}"))["inputs"]["then_clarity"] is False
    approve(client, repo, run_id)
    time.sleep(0.3)
    assert clarity_runs(client) == []
    assert ok(client.get(f"/repos/{repo}/brainstorm"))["then_clarity"] is False  # no active run


def test_then_clarity_survives_a_restart(home: Home, fake: FakeEngine, git_repo: Path) -> None:
    with TestClient(create_app(home, engines=EngineRegistry({"fake": fake}))) as first:
        ok(first.post("/repos", json={"path": str(git_repo), "name": "app"}), 201)
        body = {"then_clarity": True}
        run_id = ok(first.post("/repos/app/brainstorm", json=body), 202)["run_id"]
        wait_turn(first, run_id, 1)
    with TestClient(create_app(home, engines=EngineRegistry({"fake": fake}))) as second:
        assert ok(second.get("/repos/app/brainstorm"))["then_clarity"] is True
        approve(second, "app", run_id)
        assert ok(second.get(f"/runs/{wait_clarity(second)['id']}"))["inputs"]["mode"] == "mixed"


def test_then_clarity_refused_is_audited(
    client: TestClient, repo: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from compose.access import audit
    from compose.api import app as api_app
    from compose.runner.errors import RunError

    def refuse(*args: Any, **kwargs: Any) -> Any:
        raise RunError("Repo app already has an active foundation run")

    monkeypatch.setattr(api_app, "start_clarity_run", refuse)
    run_id = ok(client.post(f"/repos/{repo}/brainstorm", json={"then_clarity": True}), 202)[
        "run_id"
    ]
    approve(client, repo, run_id)
    db = client.app.state.server.db  # type: ignore[attr-defined]
    deadline = time.monotonic() + 10
    while not (rows := audit.query(db, repo_ids=None, action="start_clarity_refused")):
        assert time.monotonic() < deadline
        time.sleep(0.05)
    assert rows[0].run_id == run_id
    assert rows[0].detail == {
        "mode": "mixed", "after_brainstorm": run_id,
        "error": "Repo app already has an active foundation run",
    }  # fmt: skip
    assert ok(client.get(f"/runs/{run_id}"))["status"] == "completed"
    assert clarity_runs(client) == []


def test_then_clarity_mode_is_checked(client: TestClient, repo: str) -> None:
    body = {"then_clarity": True, "clarity_mode": "interactive"}
    assert client.post(f"/repos/{repo}/brainstorm", json=body).status_code == 422
    assert client.post(f"/repos/{repo}/brainstorm", json={"clarity_mode": "x"}).status_code == 422
