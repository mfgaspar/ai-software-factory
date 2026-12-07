"""Foundation run events become items of the repo's session thread."""

# ruff: noqa: F811  (fixtures imported from the API and CLI brainstorming tests)

from __future__ import annotations

import json
import time
from collections.abc import Callable
from typing import Any

from click.testing import Result
from fastapi.testclient import TestClient

from compose.api import events
from compose.core import store
from compose.core.db import Database, open_database
from compose.core.home import Home
from compose.core.ids import new_id
from compose.core.models import Repo, Run
from compose.engines.fake import Act, FakeEngine, Script
from compose.runner.state import RunFiles
from compose.session import store as sessions
from compose.session.mapper import SessionSink, activity_label
from compose.session.models import ItemKind, Phase, SessionItem
from tests.unit.test_api_brainstorming import (  # noqa: F401  (fixtures)
    FIRST_REPLY,
    client,
    failed_brainstorming,
    fake,
    ok,
    repo,
    wait,
    wait_turn,
)
from tests.unit.test_cli_brainstorming import brainstorming_runs
from tests.unit.test_cli_brainstorming import fake as cli_fake  # noqa: F401  (fixture)
from tests.unit.test_cli_brainstorming import repo as cli_repo  # noqa: F401  (fixture)


def until(check: Callable[[], Any], timeout: float = 10) -> Any:
    deadline = time.monotonic() + timeout
    while not (found := check()):
        assert time.monotonic() < deadline, "timed out"
        time.sleep(0.05)
    return found


def thread(home: Home, repo_name: str = "app") -> list[SessionItem]:
    db = open_database(home)
    try:
        found = store.select(db, Repo, "name = ?", (repo_name,))
        session = sessions.active_session(db, found[0], create=False)
        return [] if session is None else sessions.items(db, session.id)
    finally:
        db.close()


def kinds(items: list[SessionItem]) -> list[str]:
    return [item.kind.value for item in items]


def test_brainstorming_turn_appends_chapter_message_and_reply(
    client: TestClient, repo: str, home: Home
) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorming", json={"message": "A counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorming/messages", json={"message": "Postgres", "by": "Rui"}
        ),
        202,
    )
    wait_turn(client, run_id, 2)

    items = thread(home)
    assert items[0].kind == ItemKind.CHAPTER_STARTED
    assert items[0].payload == {"phase": "brainstorming"}
    said = [
        (i.kind.value, i.by, i.payload["text"])
        for i in items
        if i.kind in (ItemKind.MESSAGE, ItemKind.REPLY)
    ]
    assert said[0][0] == "message" and said[0][2] == "A counter" and said[0][1]
    assert said[1] == ("reply", None, FIRST_REPLY)
    assert said[2] == ("message", "Rui", "Postgres")
    assert said[3] == ("reply", None, "Noted: Postgres.")
    assert all(i.payload["delivery"] == "sent" for i in items if i.kind == ItemKind.MESSAGE)
    assert [i.seq for i in items] == list(range(1, len(items) + 1))
    assert sum(1 for i in items if i.kind == ItemKind.CHAPTER_STARTED) == 1


def test_consolidation_run_appends_fidelity_chapter_and_activity(
    client: TestClient, repo: str, home: Home
) -> None:
    run_id = ok(client.post(f"/repos/{repo}/consolidation", json={}), 202)["run_id"]
    wait(client, run_id, "paused")

    items = thread(home)
    chapters = [i for i in items if i.kind == ItemKind.CHAPTER_STARTED]
    assert [c.payload["phase"] for c in chapters] == ["fidelity_consolidation"]
    activity = [i for i in items if i.kind == ItemKind.ACTIVITY]
    assert activity and all(i.run_id == run_id for i in activity)
    assert all(i.payload["label"] for i in activity)
    assert any(i.payload["state"] == "done" for i in activity)


def test_failed_run_marks_running_activity_failed(
    client: TestClient, repo: str, fake: FakeEngine, home: Home
) -> None:
    run_id = failed_brainstorming(client, repo, fake)
    items = thread(home)
    status = [i for i in items if i.kind == ItemKind.RUN_STATUS]
    assert status and status[-1].payload["state"] == "failed"
    assert status[-1].payload["error"]
    activity = [i for i in items if i.kind == ItemKind.ACTIVITY and i.run_id == run_id]
    assert activity
    assert not any(i.payload["state"] == "running" for i in activity)
    assert any(i.payload["state"] == "failed" for i in activity)


def _run(db: Database, workflow: str, parent: str | None = None) -> Run:
    demo = store.select(db, Repo, "name = ?", ("demo",)) or [
        store.insert(db, Repo(id=new_id("repo"), name="demo", path="/tmp/demo"))
    ]
    return store.insert(
        db,
        Run(
            id=new_id("run"),
            repo_id=demo[0].id,
            workflow_id=workflow,
            workflow_version="1.0.0",
            parent_run_id=parent,
        ),
    )


def test_non_foundation_runs_are_ignored(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    other = _run(db, "feat")
    foundation = _run(db, "brainstorming")
    child = _run(db, "brainstorming", parent=foundation.id)
    for run in (other, child):
        sink({"type": "run_started", "run_id": run.id})
        sink({"type": "agent_reply", "run_id": run.id, "text": "hi", "seq": 1})
    sink({"type": "agent_reply", "run_id": "run_missing", "text": "hi"})
    repo = store.select(db, Repo)[0]
    assert sessions.active_session(db, repo, create=False) is None

    sink({"type": "run_started", "run_id": foundation.id})
    session = sessions.active_session(db, repo, create=False)
    assert session is not None
    assert kinds(sessions.items(db, session.id)) == ["chapter_started"]


def test_sink_swallows_errors(db: Database, home: Home) -> None:
    run = _run(db, "brainstorming")
    db.close()
    SessionSink(db, home)({"type": "run_started", "run_id": run.id})  # must not raise


def test_second_brainstorming_run_stays_in_chapter(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    a, b = _run(db, "brainstorming"), _run(db, "brainstorming")
    sink({"type": "run_started", "run_id": a.id})
    sink({"type": "run_started", "run_id": b.id})
    consolidation = _run(db, "consolidation-validate")
    sink({"type": "run_started", "run_id": consolidation.id})
    session = sessions.active_session(db, store.select(db, Repo)[0], create=False)
    assert session is not None
    assert sessions.current_chapter(db, session.id) == (2, Phase.FIDELITY_CONSOLIDATION)


def test_mapper_is_idempotent_on_replayed_events(client: TestClient, repo: str, home: Home) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorming", json={"message": "A counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)
    ok(
        client.post(
            f"/repos/{repo}/brainstorming/messages", json={"message": "Postgres", "by": "Rui"}
        ),
        202,
    )
    wait_turn(client, run_id, 2)
    before = [(i.seq, i.kind, i.key) for i in thread(home)]
    assert before
    # live keys are the log line numbers, so a replay lines up with them
    assert all(k and k.startswith(f"{run_id}:") for _, _, k in before)

    db = open_database(home)
    try:
        sink = SessionSink(db, home)
        path = RunFiles(home.run_dir(run_id)).log
        logged = events.read(path, limit=100_000)
        for _ in range(2):
            for event in logged:
                sink(event)
    finally:
        db.close()
    assert [(i.seq, i.kind, i.key) for i in thread(home)] == before


def test_events_without_seq_get_deterministic_keys(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    run = _run(db, "brainstorming")  # no log file: falls back to type/step/exec/turn
    event = {"type": "agent_reply", "run_id": run.id, "exec_id": "ex1", "turn": 1, "text": "a"}
    sink(event)
    sink(dict(event))
    session = sessions.active_session(db, store.select(db, Repo)[0], create=False)
    assert session is not None
    found = sessions.items(db, session.id)
    assert [i.key for i in found] == [f"{run.id}:agent_reply::ex1:1"]


def test_activity_label() -> None:
    step = {"type": "step_started", "step_id": "validate_docs"}
    assert activity_label(step) == "Validating foundation documents"
    assert activity_label({**step, "step_id": "apply.answers"}) == "Working on apply answers"
    assert activity_label({**step, "quiet": True}) is None
    # a loop around the conversation step would repeat "Discussing the design"
    assert activity_label({**step, "step_id": "conversation", "step_type": "do-while"}) is None
    assert (
        activity_label({**step, "step_id": "talk", "step_type": "conversation"})
        == "Discussing the design"
    )
    assert activity_label({"type": "step_started"}) is None

    def tool(name: str, **args: Any) -> dict[str, Any]:
        inner = {"kind": "tool_call", "name": name, "input": args, "call_id": "c"}
        return {"type": "engine_event", "event": inner}

    assert activity_label(tool("Read", file_path="docs/a.md")) == "Read docs/a.md"
    assert activity_label(tool("Grep", pattern="TODO")) == "Searched for 'TODO'"
    assert activity_label(tool("Write", file_path="x")) is None
    assert activity_label({"type": "engine_event", "event": {"kind": "usage_update"}}) is None
    assert activity_label({"type": "run_paused"}) is None


def test_cli_started_brainstorming_posts_into_session(
    cli: Callable[..., Result], cli_fake: FakeEngine, cli_repo: Any, home: Home
) -> None:
    result = cli("brainstorming", "docs/idea.md", "-d")
    assert result.exit_code == 0, result.output
    run = brainstorming_runs()[0]
    items = thread(home, cli_repo.name)
    assert items[0].kind == ItemKind.CHAPTER_STARTED
    replies = [i for i in items if i.kind == ItemKind.REPLY]
    assert [r.payload["text"] for r in replies] == [FIRST_REPLY]
    assert replies[0].run_id == run.id
    assert json.dumps(items[0].payload)


def test_paused_brainstorming_turn_leaves_no_running_activity(
    client: TestClient, repo: str, home: Home
) -> None:
    run_id = ok(client.post(f"/repos/{repo}/brainstorming", json={"message": "A counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)

    def paused() -> list[SessionItem]:  # the run's pause is mapped as its task returns
        found = thread(home)
        if any(i.kind == ItemKind.RUN_STATUS and i.payload["state"] == "paused" for i in found):
            return found
        return []

    items = until(paused)
    activity = [i for i in items if i.kind == ItemKind.ACTIVITY and i.run_id == run_id]
    assert activity
    assert not any(i.payload["state"] == "running" for i in activity)


def test_agent_reply_with_question_block_yields_reply_and_question(
    client: TestClient, repo: str, home: Home, fake: FakeEngine
) -> None:
    asked = "Which store?\n\n```compose-question\nselect: single\nprompt: Pick one\n"
    asked += "options: [pg, sqlite]\nrecommended: [pg]\n```"
    original = fake.scripts

    def script(task: Any, cwd: Any, options: Any) -> Any:
        if task.text == "ask":
            return Script(final_text=asked)
        return original(task, cwd, options)

    fake.scripts = script
    run_id = ok(client.post(f"/repos/{repo}/brainstorming", json={"message": "A counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)
    ok(
        client.post(f"/repos/{repo}/brainstorming/messages", json={"message": "ask", "by": "Rui"}),
        202,
    )
    wait_turn(client, run_id, 2)

    items = thread(home)
    reply, question = [i for i in items if i.kind in (ItemKind.REPLY, ItemKind.QUESTION)][-2:]
    assert reply.kind == ItemKind.REPLY and reply.payload == {"text": "Which store?"}
    assert question.kind == ItemKind.QUESTION
    assert question.key == f"{reply.key}:q"
    assert question.payload == {
        "question_id": "B-2",
        "source": "brainstorming",
        "select": "single",
        "prompt": "Pick one",
        "details": [],
        "options": ["pg", "sqlite"],
        "recommended": ["pg"],
        "allow_other": True,
        "required": True,
        "answer": None,
        "obsolete": False,
    }


def test_what_the_agent_says_reaches_the_thread_while_its_turn_runs(
    client: TestClient, repo: str, home: Home, fake: FakeEngine
) -> None:
    original = fake.scripts

    def script(task: Any, cwd: Any, options: Any) -> Any:
        if task.text == "slow":
            return Script(
                actions=[Act(say="Let me check."), Act(tool="Read", sleep=1.5)],
                final_text="All checked.",
            )
        return original(task, cwd, options)

    fake.scripts = script
    run_id = ok(client.post(f"/repos/{repo}/brainstorming", json={"message": "A counter"}), 202)[
        "run_id"
    ]
    wait_turn(client, run_id, 1)
    ok(client.post(f"/repos/{repo}/brainstorming/messages", json={"message": "slow", "by": "Rui"}), 202)

    def said() -> list[str]:
        return [i.payload["text"] for i in thread(home) if i.kind == ItemKind.REPLY]

    until(lambda: "Let me check." in said())  # before the turn is over
    wait_turn(client, run_id, 2)
    assert said()[-2:] == ["Let me check.", "All checked."]
    assert said().count("Let me check.") == 1


def test_handoff_block_marks_reply_without_a_card(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    run = _run(db, "brainstorming")
    text = "Ready.\n```compose-handoff\n```"
    sink({"type": "agent_reply", "run_id": run.id, "turn": 1, "text": text, "seq": 1})
    found = sessions.items(db, sessions.active_session(db, store.select(db, Repo)[0]).id)
    assert kinds(found) == ["reply"]
    assert found[0].payload == {"text": "Ready.", "handoff_requested": True}


def _ask(run_id: str, turn: int, prompt: str) -> dict[str, Any]:
    text = f"```compose-question\nselect: text\nprompt: {prompt}\n```"
    return {"type": "agent_reply", "run_id": run_id, "turn": turn, "text": text, "seq": turn}


def test_a_newer_card_or_the_handoff_makes_open_brainstorming_cards_obsolete(
    db: Database, home: Home
) -> None:
    sink = SessionSink(db, home)
    run = _run(db, "brainstorming")
    sink(_ask(run.id, 1, "First?"))
    sink(_ask(run.id, 2, "Second?"))
    session = sessions.active_session(db, store.select(db, Repo)[0])
    assert session is not None

    def cards() -> dict[str, bool]:
        found = sessions.items(db, session.id)
        return {i.payload["prompt"]: i.payload["obsolete"] for i in found if i.kind == "question"}

    assert cards() == {"First?": True, "Second?": False}
    sink({"type": "handoff_waiting", "run_id": run.id, "round": 1, "seq": 3})
    assert cards() == {"First?": True, "Second?": True}
    sink(_ask(run.id, 2, "Second?"))  # a replay adds nothing and reopens nothing
    assert cards() == {"First?": True, "Second?": True}


def test_a_refused_approval_is_said_in_the_thread(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    run = _run(db, "brainstorming")
    sink({"type": "approval_refused", "run_id": run.id, "turn": 2, "by": "Ana", "seq": 4})
    found = sessions.items(db, sessions.active_session(db, store.select(db, Repo)[0]).id)
    assert kinds(found) == ["reply"]
    assert "Tech lead" in found[0].payload["text"]


def test_any_failed_foundation_run_offers_retry(db: Database, home: Home) -> None:
    sink = SessionSink(db, home)
    for workflow in ("brainstorming", "consolidation"):
        run = _run(db, workflow)
        sink({"type": "run_finished", "run_id": run.id, "status": "failed", "error": "x"})
    found = sessions.items(db, sessions.active_session(db, store.select(db, Repo)[0]).id)
    assert [i.payload.get("retry") for i in found if i.kind == "run_status"] == [True, True]
