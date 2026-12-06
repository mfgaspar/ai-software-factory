"""The handoff card: the reviewer has passed the design summary, and a project member
either starts Fidelity Review (the approval) or keeps talking, over fake-engine runs
executing in a signed-in server."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from compose.access import audit
from compose.access.oidc import TokenVerifier
from compose.api.app import create_app
from compose.clarity import design
from compose.clarity import service as clarity
from compose.core import store
from compose.core.home import Home
from compose.core.models import Repo
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import FakeEngine, Script, edit
from compose.engines.registry import EngineRegistry
from tests.unit.clarity_helpers import skills
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api import DEMO, GATED
from tests.unit.test_api_access import CONFIG, as_, db_of, grant, ok
from tests.unit.test_api_session_messages import (
    SUMMARY,
    items,
    opened,
    post,
    prompts,
    runs,
    until,
    wait,
    wait_turn,
)

SKILL = "clarity-brainstorm"
REVIEW = "clarity-brainstorm-review"
HANDOFF = "That is everything.\n\n```compose-handoff\n```"
READY = "REVIEW: READY\n- Reworded G-1\n"
CLARITY = skills()


ASKED = "One thing.\n\n```compose-question\nselect: text\nprompt: Who uses it?\n```"


class Scripts:
    """The fake skills; ``review`` is what the reviewer says (READY, else a question)."""

    def __init__(self) -> None:
        self.review = READY

    def __call__(self, task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, SUMMARY), final_text="What should it count?")
        if task.text == REVIEW:
            return Script(final_text=self.review)
        if task.text.startswith("clarity"):
            return CLARITY(task, cwd, options)
        if task.text == "That's all":
            return Script(final_text=HANDOFF)
        return Script(final_text=f"Noted: {task.text}.")


@pytest.fixture
def issuer() -> FakeIssuer:
    return FakeIssuer()


@pytest.fixture
def scripts() -> Scripts:
    return Scripts()


@pytest.fixture
def fake(scripts: Scripts) -> FakeEngine:
    return FakeEngine(scripts)


@pytest.fixture
def client(
    home: Home, compose_home: Path, fake: FakeEngine, issuer: FakeIssuer
) -> Iterator[TestClient]:
    (compose_home / "config.yml").write_text(CONFIG)
    verifier = TokenVerifier(issuer.issuer, ["compose-desktop"], jwks=issuer.jwks)
    app = create_app(home, engines=EngineRegistry({"fake": fake}), verifier=verifier)
    with TestClient(app) as c:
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


def card(client: TestClient, ana: dict[str, str]) -> tuple[str, dict[str, Any]]:
    """A brainstorm Ana opened, whose second turn proposed the handoff and whose review
    passed: its run id and the handoff card."""
    run_id = opened(client, ana)
    post(client, ana, "That's all")
    found = until(lambda: items(client, ana, "handoff"))
    wait(client, ana, run_id, "paused")
    return run_id, found[-1]


def decide(client: TestClient, who: dict[str, str], item: dict[str, Any], choice: str) -> Any:
    return client.post(
        f"/repos/app/session/handoff/{item['id']}", json={"choice": choice}, headers=who
    )


def summary(client: TestClient) -> design.Summary:
    server = client.app.state.server  # type: ignore[attr-defined]
    (found,) = store.select(db_of(client), Repo, "name = ?", ("app",))
    workdir = clarity.workdir(server.home, found, server.config.clarity.branch)
    assert workdir is not None
    loaded = design.load(workdir / design.DESIGN_FILE)
    assert loaded is not None
    return loaded


def test_start_fidelity_review_records_approval_by_clicker_and_starts_clarity(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id, item = card(client, ana)
    assert item["payload"]["decision"] is None
    assert item["payload"]["fixes"] == ["Reworded G-1"]
    assert summary(client).status == "draft"

    done = ok(decide(client, rui, item, "start"))["item"]
    assert done["payload"]["decision"]["choice"] == "start"
    assert done["payload"]["decision"]["by"] == "Rui"
    assert done["payload"]["decision"]["actor_id"].endswith("|rui")  # the clicker's id
    wait(client, rui, run_id, "completed")
    approved = summary(client)
    assert (approved.status, approved.approved_by, approved.revision) == ("approved", "Rui", 1)

    started = until(lambda: runs(client, "clarity"))
    assert len(started) == 1 and started[0].started_by == "Rui"
    chapters = until(
        lambda: [
            i for i in items(client, rui, "chapter_started")
            if i["payload"]["phase"] == "fidelity_review"
        ]
    )  # fmt: skip
    assert chapters[-1]["run_id"] == started[0].id
    rows = audit.query(db_of(client), repo_ids=None, action="session_handoff")
    assert [(r.actor_name, r.detail["choice"]) for r in rows] == [("Rui", "start")]
    assert len(runs(client, "clarity")) == 1  # started once, not by the older path as well


def test_any_member_can_start_fidelity_review(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    _, item = card(client, ana)
    assert decide(client, rui, item, "start").status_code == 200  # a member, not a Tech lead


def test_keep_talking_continues_brainstorm(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id, item = card(client, ana)
    queued = post(client, ana, "One more thing")  # a message never decides the handoff
    assert queued["payload"]["delivery"] == "queued"

    done = ok(decide(client, ana, item, "keep_talking"))["item"]
    assert done["payload"]["decision"]["choice"] == "keep_talking"
    wait_turn(client, ana, run_id, 3)  # the queued message was the next turn
    assert prompts(fake)[-1] == "One more thing"
    assert summary(client).status == "draft"
    assert runs(client, "clarity") == []


def test_handoff_decided_twice_is_409(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id, item = card(client, ana)
    ok(decide(client, ana, item, "keep_talking"))
    wait_turn(client, ana, run_id, 2)
    assert decide(client, rui, item, "start").status_code == 409
    assert decide(client, ana, item, "keep_talking").status_code == 409
    message = items(client, ana, "message")[0]
    assert decide(client, ana, message, "start").status_code == 404
    assert decide(client, ana, item, "approve").status_code == 422


def test_old_routes_refuse_a_handoff_paused_run_and_point_to_the_card(
    client: TestClient, ana: dict[str, str]
) -> None:
    run_id, item = card(client, ana)
    pointer = f"/repos/app/session/handoff/{item['id']}"
    for path, body in (
        ("/repos/app/brainstorm/messages", {"message": "hello", "by": "Ana"}),
        ("/repos/app/brainstorm", {"message": "hello"}),
        ("/repos/app/brainstorm", {}),
    ):
        response = client.post(path, json=body, headers=ana)
        assert response.status_code == 409, (path, body, response.text)
        assert pointer in response.json()["detail"]
    assert wait(client, ana, run_id, "paused")["status"] == "paused"  # untouched
    assert ok(decide(client, ana, item, "keep_talking"))["item"]["payload"]["decision"]


def test_answering_a_reviewer_card_is_the_next_turn(
    client: TestClient, fake: FakeEngine, scripts: Scripts, ana: dict[str, str]
) -> None:
    scripts.review = ASKED
    run_id = opened(client, ana)
    post(client, ana, "That's all")
    wait_turn(client, ana, run_id, 2)  # the review asked: back to the conversation
    card = next(q for q in items(client, ana, "question") if q["payload"]["question_id"] == "R-1")
    assert card["payload"]["prompt"] == "Who uses it?"
    assert items(client, ana, "handoff") == []

    body = {"values": [], "other": "Teachers"}
    url = f"/repos/app/session/questions/{card['id']}/answer"
    ok(client.post(url, json=body, headers=ana))
    wait_turn(client, ana, run_id, 3)
    told = prompts(fake)[-1]
    assert "Who uses it?" in told and "Teachers" in told
