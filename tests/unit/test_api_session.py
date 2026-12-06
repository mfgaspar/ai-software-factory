"""The foundation session read API: pages, header state, stream and access."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from compose.api import routes_session
from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.session import store as sessions
from compose.session.models import ItemKind
from tests.unit import test_api_access as access
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api_access import as_, db_of, ok

# the access tests' fixtures: a signed-in server with one repo, and an admin's headers
admin, client, issuer, repo = access.admin, access.client, access.issuer, access.repo


def _session(client: TestClient, repo: str, admin: dict[str, str]) -> Any:
    return ok(client.get(f"/repos/{repo}/session", headers=admin))


def _repo_row(client: TestClient) -> Repo:
    found = store.select(db_of(client), Repo, "name = ?", ("app",))
    return found[0]


def _append(client: TestClient, kind: ItemKind, payload: dict[str, Any], **kw: Any) -> Any:
    db = db_of(client)
    session = sessions.active_session(db, _repo_row(client))
    assert session is not None
    return sessions.append(db, session, kind, payload, **kw)


def _run(
    client: TestClient, status: RunStatus, workflow: str = "brainstorming", *, posted: bool = True
) -> None:
    """A foundation run; ``posted``: it has said something in the active session."""
    run = store.insert(
        db_of(client),
        Run(
            id=f"run_{status.value}_{workflow}",
            repo_id=_repo_row(client).id,
            workflow_id=workflow,
            workflow_version="1",
            status=status,
        ),
    )
    if posted:
        _append(client, ItemKind.REPLY, {"text": "said"}, run_id=run.id)


def test_get_session_creates_and_returns_empty_thread(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    body = _session(client, repo, admin)
    assert body["items"] == [] and body["has_more"] is False
    assert body["session"]["status"] == "active"
    assert body["session"]["created_by"] == "Root"
    assert body["state"] == {
        "chapter": None,
        "state": "idle",
        "activity_label": None,
        "queued": 0,
        "starting_point": "new_project",
        "published_documents": 0,
        "documents": [],
    }
    assert _session(client, repo, admin)["session"]["id"] == body["session"]["id"]


def test_session_items_are_paged_newest_first(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    for n in range(250):
        _append(client, ItemKind.MESSAGE, {"text": str(n), "delivery": "sent"}, by="root")
    first = _session(client, repo, admin)
    assert len(first["items"]) == 200 and first["has_more"] is True
    assert [i["seq"] for i in first["items"]] == list(range(51, 251))
    assert set(first["items"][0]) == {
        "id",
        "seq",
        "chapter",
        "kind",
        "at",
        "by",
        "run_id",
        "payload",
    }
    rest = ok(client.get(f"/repos/{repo}/session?before_seq=51", headers=admin))
    assert [i["seq"] for i in rest["items"]] == list(range(1, 51))
    assert rest["has_more"] is False


def test_state_waiting_for_you_when_unanswered_card_is_newest(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    _append(client, ItemKind.MESSAGE, {"text": "hi", "delivery": "queued"})
    _append(client, ItemKind.CHAPTER_STARTED, {"phase": "brainstorming"})
    _append(client, ItemKind.ACTIVITY, {"label": "Reading", "state": "running"})
    question = _append(client, ItemKind.QUESTION, {"answer": None, "obsolete": False})
    state = _session(client, repo, admin)["state"]
    assert state["state"] == "waiting_for_you"
    assert (state["queued"], state["activity_label"], state["chapter"]) == (
        1,
        "Reading",
        "brainstorming",
    )
    sessions.update_payload(db_of(client), question, answer={"value": "x"})
    assert _session(client, repo, admin)["state"]["state"] == "idle"
    handoff = _append(client, ItemKind.HANDOFF, {"decision": None})
    assert _session(client, repo, admin)["state"]["state"] == "waiting_for_you"
    sessions.update_payload(db_of(client), handoff, decision="accept")
    _run(client, RunStatus.COMPLETED)
    assert _session(client, repo, admin)["state"]["state"] == "done"


def test_state_working_while_run_running(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    _run(client, RunStatus.RUNNING)
    assert _session(client, repo, admin)["state"]["state"] == "working"
    _append(client, ItemKind.QUESTION, {"answer": None, "obsolete": False})
    assert _session(client, repo, admin)["state"]["state"] == "working"
    db_of(client).execute("UPDATE runs SET status = 'failed'")
    assert _session(client, repo, admin)["state"]["state"] == "waiting_for_you"
    db_of(client).execute("UPDATE session_items SET payload_json = '{\"obsolete\": true}'")
    assert _session(client, repo, admin)["state"]["state"] == "failed"


def test_state_only_counts_the_runs_of_this_session(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    _run(client, RunStatus.FAILED)  # the session before this one's run
    assert _session(client, repo, admin)["state"]["state"] == "failed"
    sessions.archive_and_create(db_of(client), _repo_row(client), "Ana")
    assert _session(client, repo, admin)["state"]["state"] == "idle"
    _run(client, RunStatus.COMPLETED, "consolidation", posted=False)  # not in this session either
    assert _session(client, repo, admin)["state"]["state"] == "idle"


def test_starting_point_new_vs_existing(
    client: TestClient, repo: str, admin: dict[str, str], git_repo: Path
) -> None:
    assert _session(client, repo, admin)["state"]["starting_point"] == "new_project"
    memory = git_repo / ".compose" / "memory"
    memory.mkdir(parents=True)
    (memory / "constitution.md").write_text("# c\n")
    (memory / "vision.md").write_text("# v\n")
    state = _session(client, repo, admin)["state"]
    assert state["starting_point"] == "existing_project"
    assert state["published_documents"] == 2


def test_archived_session_is_read_only(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    _append(client, ItemKind.MESSAGE, {"text": "first words", "delivery": "sent"})
    db = db_of(client)
    old = sessions.active_session(db, _repo_row(client))
    assert old is not None
    sessions.archive_and_create(db, _repo_row(client), "root")
    listed = ok(client.get(f"/repos/{repo}/sessions", headers=admin))
    assert [s["status"] for s in listed] == ["active", "archived"]
    assert listed[1]["items"] == 1 and listed[1]["first_message"] == "first words"
    got = ok(client.get(f"/repos/{repo}/sessions/{old.id}", headers=admin))
    assert got["session"]["status"] == "archived" and len(got["items"]) == 1
    assert client.post(f"/repos/{repo}/sessions/{old.id}", headers=admin).status_code == 405
    assert client.get(f"/repos/{repo}/sessions/ses_nope", headers=admin).status_code == 404


def test_session_routes_need_sign_in_and_let_any_signed_in_person_view(
    client: TestClient, repo: str, issuer: FakeIssuer
) -> None:
    stranger = as_(issuer, "eve")
    ok(client.get("/me", headers=stranger))
    for url in (
        f"/repos/{repo}/session",
        f"/repos/{repo}/sessions",
        f"/repos/{repo}/sessions/x",
    ):
        assert client.get(url).status_code == 401, url
    assert client.get(f"/repos/{repo}/session/stream").status_code == 401
    assert client.get(f"/repos/{repo}/session", headers=stranger).status_code == 200  # VIEW
    assert client.get("/repos/nope/session", headers=stranger).status_code == 404


async def test_stream_sends_added_and_updated_items(db: Database, home: Home) -> None:
    repo_row = store.insert(db, Repo(id="r", name="r", path="/nonexistent"))
    session = sessions.active_session(db, repo_row)
    assert session is not None
    first = sessions.append(db, session, ItemKind.MESSAGE, {"text": "a", "delivery": "sent"})
    gone = False

    async def disconnected() -> bool:
        return gone

    gen = routes_session.stream(
        db, home, repo_row, session.id, after_seq=1, version=1, poll=0.01, disconnected=disconnected
    )
    assert (await gen.__anext__()).startswith("event: state_changed")  # up to date: no replay
    added = sessions.append(db, session, ItemKind.QUESTION, {"answer": None, "obsolete": False})
    event = await gen.__anext__()
    assert event.startswith("event: item_added") and f'"seq": {added.seq}' in event
    assert (await gen.__anext__()).startswith("event: state_changed")
    sessions.update_payload(db, added, answer={"value": "y"})
    event = await gen.__anext__()
    assert event.startswith("event: item_updated")
    assert json.loads(event.split("data: ")[1])["payload"]["answer"] == {"value": "y"}
    assert (await gen.__anext__()).startswith("event: state_changed")
    gone = True
    assert [e async for e in gen] == []
    assert first.seq == 1


async def test_stream_ends_when_its_session_is_archived(db: Database, home: Home) -> None:
    repo_row = store.insert(db, Repo(id="r", name="r", path="/nonexistent"))
    session = sessions.active_session(db, repo_row)
    assert session is not None
    gen = routes_session.stream(db, home, repo_row, session.id, poll=0.01)
    assert (await gen.__anext__()).startswith("event: state_changed")
    fresh = sessions.archive_and_create(db, repo_row, "Ana")  # New session
    assert [e async for e in gen] == []  # it ends: the client reconnects to the new one
    gen = routes_session.stream(db, home, repo_row, fresh.id, poll=0.01)
    assert (await gen.__anext__()).startswith("event: state_changed")
    sessions.restore(db, repo_row, session.id)  # Restore archives the fresh one
    assert [e async for e in gen] == []
