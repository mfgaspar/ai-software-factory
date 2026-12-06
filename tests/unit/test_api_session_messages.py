"""Session messages: delivery, the queue, Stop, New session and Restore, over fake-engine
runs executing in a signed-in server."""

from __future__ import annotations

import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from compose.access import audit
from compose.access.oidc import TokenVerifier
from compose.api.app import create_app
from compose.consolidation import design
from compose.consolidation import service as consolidation
from compose.core import store
from compose.core.home import Home
from compose.core.models import Repo, Run
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import Act, FakeEngine, Script, edit
from compose.engines.registry import EngineRegistry
from compose.runner.state import RunFiles
from compose.session import store as sessions
from compose.session.models import FoundationSession
from tests.unit.consolidation_helpers import skills
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api import DEMO, GATED
from tests.unit.test_api_access import CONFIG, as_, db_of, grant, ok, put_member, uid

SKILL = "consolidation-brainstorming"
FIRST_REPLY = "What should it store?"
SUMMARY = """---
status: draft
revision: 1
approved_by: null
approved_at: null
---
# Demo: design summary

## Goals

- **G-1** Count words.
"""
CONSOLIDATION = skills()


class Scripts:
    """The fake skills. "slow" sleeps (once: a rerun of its turn replies at once); "wait"
    takes a second; an opening with "slowly" in it makes turn 1 take a second."""

    def __init__(self) -> None:
        self.slow_left = 1

    def __call__(self, task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            pause = [Act(sleep=1.0)] if "slowly" in (task.args or "") else []
            return Script([*pause, *edit(design.DESIGN_FILE, SUMMARY)], final_text=FIRST_REPLY)
        if task.text.startswith("consolidation"):
            return CONSOLIDATION(task, cwd, options)
        if task.text == "slow" and self.slow_left:
            self.slow_left -= 1
            return Script([Act(say="thinking"), Act(sleep=30), Act(say="never")])
        if task.text.startswith("wait"):
            return Script([Act(sleep=1.0)], final_text=f"Noted: {task.text}.")
        return Script(final_text=f"Noted: {task.text}.")


@pytest.fixture
def issuer() -> FakeIssuer:
    return FakeIssuer()


@pytest.fixture
def fake() -> FakeEngine:
    return FakeEngine(Scripts())


def _app(home: Home, fake: FakeEngine, issuer: FakeIssuer) -> TestClient:
    verifier = TokenVerifier(issuer.issuer, ["compose-desktop"], jwks=issuer.jwks)
    return TestClient(create_app(home, engines=EngineRegistry({"fake": fake}), verifier=verifier))


@pytest.fixture
def client(
    home: Home, compose_home: Path, fake: FakeEngine, issuer: FakeIssuer
) -> Iterator[TestClient]:
    (compose_home / "config.yml").write_text(CONFIG)
    with _app(home, fake, issuer) as c:
        yield c


@pytest.fixture
def admin(issuer: FakeIssuer) -> dict[str, str]:
    return as_(issuer, "root", groups=("compose-admins",))


@pytest.fixture
def repo(client: TestClient, git_repo: Path, admin: dict[str, str]) -> str:
    for name, body in (("demo", DEMO), ("gated", GATED)):
        folder = git_repo / ".compose" / "workflows" / name
        folder.mkdir(parents=True)
        (folder / "workflow.yml").write_text(body)
    ok(client.post("/repos", json={"path": str(git_repo), "name": "app"}, headers=admin), 201)
    return "app"


@pytest.fixture
def ana(client: TestClient, issuer: FakeIssuer, admin: dict[str, str], repo: str) -> Any:
    return grant(client, issuer, admin, "ana", "member")


@pytest.fixture
def rui(client: TestClient, issuer: FakeIssuer, admin: dict[str, str], repo: str) -> Any:
    return grant(client, issuer, admin, "rui", "member")


# ------------------------------------------------------------------ helpers


def post(client: TestClient, who: dict[str, str], text: str, **extra: Any) -> dict[str, Any]:
    body = {"text": text, **extra}
    answer = client.post("/repos/app/session/messages", json=body, headers=who)
    item: dict[str, Any] = ok(answer, 202)["item"]
    return item


def session(client: TestClient, who: dict[str, str]) -> dict[str, Any]:
    body: dict[str, Any] = ok(client.get("/repos/app/session", headers=who))
    return body


def items(client: TestClient, who: dict[str, str], kind: str | None = None) -> list[dict[str, Any]]:
    found = session(client, who)["items"]
    return [i for i in found if kind is None or i["kind"] == kind]


def message(client: TestClient, who: dict[str, str], item_id: str) -> dict[str, Any]:
    return next(i for i in items(client, who, "message") if i["id"] == item_id)


def runs(client: TestClient, workflow: str = "brainstorming") -> list[Run]:
    return store.select(
        db_of(client), Run, "workflow_id = ? AND parent_run_id IS NULL", (workflow,), "created_at"
    )


def until(check: Callable[[], Any], timeout: float = 20) -> Any:
    deadline = time.monotonic() + timeout
    while True:
        found = check()
        if found:
            return found
        assert time.monotonic() < deadline, "timed out"
        time.sleep(0.05)


def run_detail(client: TestClient, who: dict[str, str], run_id: str) -> dict[str, Any]:
    detail: dict[str, Any] = ok(client.get(f"/runs/{run_id}", headers=who))
    return detail


def wait(client: TestClient, who: dict[str, str], run_id: str, *statuses: str) -> dict[str, Any]:
    def reached() -> dict[str, Any] | None:
        detail = run_detail(client, who, run_id)
        return detail if detail["status"] in statuses else None

    result: dict[str, Any] = until(reached)
    return result


def wait_turn(client: TestClient, who: dict[str, str], run_id: str, turn: int) -> dict[str, Any]:
    """Until the brainstorming is paused for the message after ``turn``."""

    def waiting() -> dict[str, Any] | None:
        detail = run_detail(client, who, run_id)
        assert detail["status"] not in ("failed", "completed", "aborted"), detail.get("error")
        found = detail["waiting"] or {}
        return detail if found.get("kind") == "message" and found.get("turn") == turn else None

    result: dict[str, Any] = until(waiting)
    return result


def prompts(fake: FakeEngine) -> list[str]:
    return [task.text for task, _, _ in fake.calls]


def opened(client: TestClient, ana: dict[str, str], text: str = "Build a word counter") -> str:
    """A brainstorming opened by Ana, paused for the message after turn 1; its run id."""
    post(client, ana, text)
    run_id = until(lambda: runs(client) and runs(client)[-1].id)
    wait_turn(client, ana, run_id, 1)
    return str(run_id)


def working(client: TestClient, fake: FakeEngine, ana: dict[str, str], run_id: str) -> None:
    """Ana's "slow" turn 2 is running."""
    post(client, ana, "slow")
    wait(client, ana, run_id, "running")
    until(lambda: "slow" in prompts(fake))


# ------------------------------------------------------------------ messages


def test_message_when_idle_starts_brainstorming(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    item = post(client, ana, "Build a word counter", attachments=["docs/notes.md"])
    assert item["by"] == "Ana" and item["payload"]["delivery"] == "sent"
    [run] = runs(client)
    assert item["payload"]["turn_id"] == f"{run.id}:1"
    assert run.started_by == "Ana" and "then_consolidation" not in run.inputs
    assert run.inputs["opening"] == (
        "Build a word counter\n\nAttached files (read them before you reply):\n- docs/notes.md"
    )
    wait_turn(client, ana, run.id, 1)
    [said] = items(client, ana, "message")  # the run's own person_message added nothing
    assert said["payload"]["text"] == "Build a word counter"
    assert said["payload"]["attachments"] == ["docs/notes.md"]
    assert [i["payload"]["text"] for i in items(client, ana, "reply")] == [FIRST_REPLY]


def test_writes_need_a_member(
    client: TestClient, issuer: FakeIssuer, repo: str, ana: dict[str, str]
) -> None:
    stranger = as_(issuer, "zed")
    body = {"text": "hello"}
    assert (
        client.post("/repos/app/session/messages", json=body, headers=stranger).status_code == 403
    )
    assert client.post("/repos/app/session/stop", headers=stranger).status_code == 403
    assert client.post("/repos/app/session/new", headers=stranger).status_code == 403
    assert (
        client.post("/repos/app/session/messages", json={"text": "  "}, headers=ana).status_code
        == 422
    )


def test_message_while_running_queues(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "And count lines")
    assert item["payload"]["delivery"] == "queued" and "turn_id" not in item["payload"]
    assert session(client, ana)["state"]["queued"] == 1
    assert "And count lines" not in prompts(fake)


def test_queued_messages_delivered_together_after_turn(
    client: TestClient, fake: FakeEngine, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    post(client, ana, "wait for it")
    wait(client, ana, run_id, "running")
    first = post(client, rui, "Count lines")
    second = post(client, ana, "And words")
    assert {first["payload"]["delivery"], second["payload"]["delivery"]} == {"queued"}
    wait_turn(client, ana, run_id, 3)
    assert prompts(fake).count("Rui: Count lines\n\nAna: And words") == 1
    for sent in (first, second):
        assert message(client, ana, sent["id"])["payload"] == {
            **sent["payload"], "delivery": "sent", "turn_id": f"{run_id}:3",
        }  # fmt: skip
    assert len(items(client, ana, "message")) == 4  # nothing added twice
    assert session(client, ana)["state"]["queued"] == 0


def test_concurrent_sends_start_one_turn_and_queue_the_other(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    def send(who: dict[str, str], text: str) -> Any:
        return client.post("/repos/app/session/messages", json={"text": text}, headers=who)

    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(send, (ana, rui), ("slowly, A", "slowly, B")))
    assert [a.status_code for a in answers] == [202, 202], [a.text for a in answers]
    [run] = runs(client)
    deliveries = sorted(a.json()["item"]["payload"]["delivery"] for a in answers)
    assert deliveries == ["queued", "sent"]
    wait_turn(client, ana, run.id, 2)
    turn_ids = sorted(m["payload"]["turn_id"] for m in items(client, ana, "message"))
    assert turn_ids == [f"{run.id}:1", f"{run.id}:2"]
    assert all(m["payload"]["delivery"] == "sent" for m in items(client, ana, "message"))


def test_cancel_own_queued_message(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "Never mind this")
    cancelled = ok(client.delete(f"/repos/app/session/messages/{item['id']}", headers=ana))
    assert cancelled["item"]["payload"]["delivery"] == "cancelled"
    assert session(client, ana)["state"]["queued"] == 0
    again = client.delete(f"/repos/app/session/messages/{item['id']}", headers=ana)
    assert again.status_code == 409


def test_cannot_cancel_others_message(
    client: TestClient, fake: FakeEngine, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "Keep this")
    refused = client.delete(f"/repos/app/session/messages/{item['id']}", headers=rui)
    assert refused.status_code == 403
    assert message(client, ana, item["id"])["payload"]["delivery"] == "queued"


# ------------------------------------------------------------------ Fidelity Consolidation


def test_message_during_paused_fidelity_goes_to_fidelity(
    client: TestClient, admin: dict[str, str], ana: dict[str, str]
) -> None:
    run_id = ok(client.post("/repos/app/consolidation", json={}, headers=admin), 202)["run_id"]
    wait(client, ana, run_id, "paused")
    item = post(client, ana, "Roles: admin and viewer")
    assert item["payload"] == {**item["payload"], "delivery": "sent", "turn_id": f"{run_id}:1"}
    files = RunFiles(client.app.state.server.home.run_dir(run_id))  # type: ignore[attr-defined]
    until(lambda: files.read_state().notes)
    wait(client, ana, run_id, "paused")  # still waiting: a note answers no question
    assert files.read_state().notes == [{"text": "Roles: admin and viewer", "by": "Ana"}]
    assert runs(client) == []  # no brainstorming session
    pending = ok(client.get("/repos/app/consolidation/questions", headers=ana))
    assert [q["id"] for q in pending] == ["Q-001"]
    assert len(items(client, ana, "message")) == 1


def test_message_after_fidelity_finished_starts_new_brainstorming_chapter(
    client: TestClient, admin: dict[str, str], ana: dict[str, str]
) -> None:
    body = {"mode": "auto"}
    run_id = ok(client.post("/repos/app/consolidation", json=body, headers=admin), 202)["run_id"]
    wait(client, ana, run_id, "completed")
    statuses = until(lambda: items(client, ana, "run_status"))
    assert statuses[-1]["payload"]["state"] == "completed"
    post(client, ana, "Now add a CSV export")
    [brainstorming] = until(lambda: runs(client))
    wait_turn(client, ana, brainstorming.id, 1)
    chapters = [i["payload"]["phase"] for i in items(client, ana, "chapter_started")]
    assert chapters == ["fidelity_consolidation", "brainstorming"]


# ------------------------------------------------------------------ Stop


def test_stop_pauses_and_keeps_queue(
    client: TestClient, fake: FakeEngine, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, rui, "Count lines too")
    ok(client.post("/repos/app/session/stop", headers=ana))
    stopped = wait(client, ana, run_id, "failed")
    assert stopped["error"] == "stopped by Ana"
    time.sleep(0.3)  # the run's task has returned: its delivery leaves the queue alone
    assert message(client, ana, item["id"])["payload"]["delivery"] == "queued"
    assert session(client, ana)["state"]["queued"] == 1
    # Send now continues the stopped run: its turn reruns, then the queued message
    ok(client.post(f"/repos/app/session/messages/{item['id']}/send", headers=rui), 202)
    wait_turn(client, ana, run_id, 3)
    assert message(client, ana, item["id"])["payload"]["turn_id"] == f"{run_id}:3"
    assert prompts(fake).count("slow") == 2 and "Count lines too" in prompts(fake)


def test_stop_interrupts_turn_and_next_message_continues_it(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    ok(client.post("/repos/app/session/stop", headers=ana))
    assert wait(client, ana, run_id, "failed")["error"] == "stopped by Ana"
    status = until(lambda: [i for i in items(client, ana, "run_status") if i["run_id"] == run_id])
    assert status[-1]["payload"] == {"state": "failed", "error": "stopped by Ana", "retry": True}
    assert client.post("/repos/app/session/stop", headers=ana).status_code == 409
    item = post(client, ana, "Go on")
    assert item["payload"]["turn_id"] == f"{run_id}:3"
    wait_turn(client, ana, run_id, 3)
    assert [r.id for r in runs(client)] == [run_id]  # the same run, continued
    assert prompts(fake)[-2:] == ["slow", "Go on"]


def test_abort_after_an_earlier_stop_ends_aborted(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    ok(client.post("/repos/app/session/stop", headers=ana))
    assert wait(client, ana, run_id, "failed")["error"] == "stopped by Ana"
    scripts = fake.scripts
    assert isinstance(scripts, Scripts)
    scripts.slow_left = 1  # the rerun of the stopped turn is slow again
    post(client, ana, "Go on")
    wait(client, ana, run_id, "running")
    until(lambda: prompts(fake).count("slow") == 2)
    ok(client.post(f"/runs/{run_id}/abort", headers=ana))
    assert wait(client, ana, run_id, "aborted")["status"] == "aborted"


def test_queue_survives_restart(
    client: TestClient,
    home: Home,
    fake: FakeEngine,
    issuer: FakeIssuer,
    ana: dict[str, str],
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "Still here?")
    client.__exit__(None, None, None)  # the server stops: its run is marked failed
    with _app(home, fake, issuer) as again:
        assert message(again, ana, item["id"])["payload"]["delivery"] == "queued"
        ok(again.post(f"/repos/app/session/messages/{item['id']}/send", headers=ana), 202)
        wait_turn(again, ana, run_id, 3)
        assert message(again, ana, item["id"])["payload"]["delivery"] == "sent"


# ------------------------------------------------------------------ New session, Restore


def test_new_session_refused_while_running(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    before = session(client, ana)["session"]["id"]
    refused = client.post("/repos/app/session/new", headers=ana)
    assert refused.status_code == 409 and "working" in refused.json()["detail"]
    ok(client.post(f"/runs/{run_id}/abort", headers=ana))
    wait(client, ana, run_id, "aborted")
    fresh = ok(client.post("/repos/app/session/new", headers=ana))
    assert fresh["session"]["id"] != before and fresh["items"] == []
    listed = {s["id"]: s["status"] for s in ok(client.get("/repos/app/sessions", headers=ana))}
    assert listed == {before: "archived", fresh["session"]["id"]: "active"}


def _workdir(client: TestClient) -> Path:
    server = client.app.state.server  # type: ignore[attr-defined]
    (found,) = store.select(db_of(client), Repo, "name = ?", ("app",))
    where = consolidation.workdir(server.home, found, server.config.consolidation.branch)
    assert where is not None
    return where


def test_new_session_ends_a_brainstorming_waiting_for_a_message(
    client: TestClient, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)  # paused between turns: the brainstorming session's resting state
    summary = _workdir(client) / design.DESIGN_FILE
    assert summary.is_file() and not design.is_approved(summary)
    fresh = ok(client.post("/repos/app/session/new", headers=ana))
    assert fresh["items"] == [] and fresh["state"]["state"] == "idle"
    assert run_detail(client, ana, run_id)["status"] == "aborted"
    assert not summary.exists()  # the unapproved summary is archived beside its run, then gone
    home = client.app.state.server.home  # type: ignore[attr-defined]
    assert (home.run_dir(run_id) / "working-summary.json").is_file()
    rows = audit.query(db_of(client), repo_ids=None, action="session_new")
    assert [r.run_id for r in rows] == [run_id]
    # the next message starts a new brainstorming session in the new session
    post(client, ana, "Start over: a line counter")
    second = until(lambda: [r for r in runs(client) if r.id != run_id])
    wait_turn(client, ana, second[0].id, 1)
    assert [i["run_id"] for i in items(client, ana, "chapter_started")] == [second[0].id]


def test_new_session_cancels_queued_messages_and_ends_a_stopped_brainstorming(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "Count lines too")
    ok(client.post("/repos/app/session/stop", headers=ana))
    wait(client, ana, run_id, "failed")
    before = session(client, ana)["session"]["id"]
    ok(client.post("/repos/app/session/new", headers=ana))
    assert run_detail(client, ana, run_id)["status"] == "aborted"
    old = ok(client.get(f"/repos/app/sessions/{before}", headers=ana))
    [kept] = [i for i in old["items"] if i["id"] == item["id"]]
    assert kept["payload"]["delivery"] == "cancelled"  # never sent, nor on Restore
    ok(client.post(f"/repos/app/sessions/{before}/restore", headers=ana))
    time.sleep(0.3)
    assert "Count lines too" not in prompts(fake)


def test_new_session_refused_while_fidelity_consolidation_is_in_progress(
    client: TestClient, admin: dict[str, str], ana: dict[str, str]
) -> None:
    run_id = ok(client.post("/repos/app/consolidation", json={}, headers=admin), 202)["run_id"]
    wait(client, ana, run_id, "paused")  # waiting for answers: still in progress
    refused = client.post("/repos/app/session/new", headers=ana)
    assert refused.status_code == 409 and "Fidelity Consolidation" in refused.json()["detail"]
    first = session(client, ana)["session"]["id"]
    db = db_of(client)
    archived = sessions.archive_and_create(db, store.select(db, Repo)[0], "Ana")
    assert archived.id != first
    again = client.post(f"/repos/app/sessions/{first}/restore", headers=ana)
    assert again.status_code == 409
    assert run_detail(client, ana, run_id)["status"] == "paused"


def test_restore_ends_a_brainstorming_waiting_for_a_message(
    client: TestClient, ana: dict[str, str]
) -> None:
    first = session(client, ana)["session"]["id"]
    ok(client.post("/repos/app/session/new", headers=ana))
    run_id = opened(client, ana)
    restored = ok(client.post(f"/repos/app/sessions/{first}/restore", headers=ana))
    assert restored["session"]["id"] == first
    assert run_detail(client, ana, run_id)["status"] == "aborted"


def test_a_message_with_only_attachments_is_sent(client: TestClient, ana: dict[str, str]) -> None:
    item = post(client, ana, "", attachments=["docs/notes.md"])
    assert item["payload"]["text"] == "" and item["payload"]["attachments"] == ["docs/notes.md"]
    [run] = runs(client)
    assert run.inputs["opening"].endswith("- docs/notes.md")
    blank = client.post("/repos/app/session/messages", json={"text": " "}, headers=ana)
    assert blank.status_code == 422


def test_cancel_is_by_the_sender_not_their_name(
    client: TestClient, fake: FakeEngine, issuer: FakeIssuer, admin: dict[str, str],
    ana: dict[str, str],
) -> None:  # fmt: skip
    other = {"Authorization": f"Bearer {issuer.token('ana2', email='a2@example.com', name='Ana')}"}
    ok(client.get("/me", headers=other))
    ok(put_member(client, uid("ana2"), "member", admin))
    run_id = opened(client, ana)
    working(client, fake, ana, run_id)
    item = post(client, ana, "Mine")
    assert item["payload"]["actor_id"] == uid("ana")
    refused = client.delete(f"/repos/app/session/messages/{item['id']}", headers=other)
    assert refused.status_code == 403  # the same name, another person
    ok(client.delete(f"/repos/app/session/messages/{item['id']}", headers=ana))


def test_restore_makes_archived_session_active(client: TestClient, ana: dict[str, str]) -> None:
    first = session(client, ana)["session"]["id"]
    second = ok(client.post("/repos/app/session/new", headers=ana))["session"]["id"]
    restored = ok(client.post(f"/repos/app/sessions/{first}/restore", headers=ana))
    assert restored["session"]["id"] == first and restored["session"]["status"] == "active"
    assert session(client, ana)["session"]["id"] == first
    listed = {s["id"]: s["status"] for s in ok(client.get("/repos/app/sessions", headers=ana))}
    assert listed == {first: "active", second: "archived"}
    row = store.get(db_of(client), FoundationSession, first)
    assert row is not None and row.restored_from == second and row.archived_at is None
    again = client.post(f"/repos/app/sessions/{first}/restore", headers=ana)
    assert again.status_code == 409
    assert client.post("/repos/app/sessions/ses_nope/restore", headers=ana).status_code == 404


def test_stop_before_a_run_starts_pauses_it(client: TestClient, ana: dict[str, str]) -> None:
    server = client.app.state.server  # type: ignore[attr-defined]
    (found,) = store.select(db_of(client), Repo, "name = ?", ("app",))
    run = server.runner().create_run(found, "consolidation")  # created, no step started yet
    stopped = ok(client.post("/repos/app/session/stop", headers=ana))
    assert stopped["status"] == "paused"
    assert run_detail(client, ana, run.id)["status"] == "paused"


def test_retry_reruns_a_failed_fidelity_consolidation(
    client: TestClient, fake: FakeEngine, admin: dict[str, str], ana: dict[str, str]
) -> None:
    original = fake.scripts
    failures = [1]

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text.startswith("consolidation") and failures:
            failures.pop()
            return Script(fail="engine crashed")
        return original(task, cwd, options)

    fake.scripts = scripts
    run_id = ok(client.post("/repos/app/consolidation", json={}, headers=admin), 202)["run_id"]
    wait(client, ana, run_id, "failed")
    status = until(lambda: [s for s in items(client, ana, "run_status") if s["run_id"] == run_id])
    assert status[-1]["payload"]["state"] == "failed" and status[-1]["payload"]["retry"] is True
    assert session(client, ana)["state"]["state"] == "failed"
    ok(client.post(f"/repos/app/session/retry/{run_id}", headers=ana), 202)
    wait(client, ana, run_id, "paused", "completed")  # the same run, rerun
    assert [r.id for r in runs(client, "consolidation")] == [run_id]
