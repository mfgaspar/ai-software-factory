"""Answering question cards: Brainstorming cards become the person's next message, Fidelity
Review cards are recorded for their question and resume the paused run, over fake-engine
runs executing in a signed-in server."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from compose.access import audit
from compose.access.oidc import TokenVerifier
from compose.api.app import create_app
from compose.consolidation import design
from compose.consolidation import service as consolidation
from compose.core import store
from compose.core.home import Home
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import FakeEngine, Script, edit
from compose.engines.registry import EngineRegistry
from compose.repos import registry
from compose.session import store as sessions
from compose.session.models import SessionItem
from tests.unit.consolidation_helpers import GAP, skills
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api import DEMO, GATED
from tests.unit.test_api_access import CONFIG, as_, db_of, grant, ok
from tests.unit.test_api_session_messages import (
    SUMMARY,
    items,
    opened,
    prompts,
    runs,
    until,
    wait,
    wait_turn,
)

SKILL = "consolidation-brainstorming"
ASKED = (
    "Which store?\n\n```compose-question\nselect: {select}\nprompt: Pick\n"
    "options: [sqlite, files, memory]\nrecommended: [sqlite]\n```"
)
MULTI = {
    "id": "Q-004",
    "kind": "gap",
    "question": "Which extras?",
    "options": ["x", "y", "z"],
    "select": "multiple",
    "free_text": False,
}
CHOICE = {"id": "Q-003", "kind": "gap", "question": "Which db?", "options": ["pg", "my"]}
APPROVAL = {
    "id": "Q-009",
    "kind": "approval",
    "question": "Approve the PRD?",
    "options": ["approve", "reject"],
    "free_text": False,
    "approver": "Carol",
}
CONSOLIDATION = skills(drafted=[GAP, CHOICE, APPROVAL])
CONSOLIDATION_MULTI = skills(drafted=[GAP, MULTI])


class Scripts:
    def __init__(self) -> None:
        self.select = "single"
        self.multi = False

    def __call__(self, task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(
                edit(design.DESIGN_FILE, SUMMARY), final_text=ASKED.format(select=self.select)
            )
        if task.text.startswith("consolidation"):
            return (CONSOLIDATION_MULTI if self.multi else CONSOLIDATION)(task, cwd, options)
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


@pytest.fixture
def carol(client: TestClient, issuer: FakeIssuer, admin: dict[str, str], repo: str) -> Any:
    return grant(client, issuer, admin, "carol", "tech_lead")


def cards(client: TestClient, who: dict[str, str]) -> list[dict[str, Any]]:
    return items(client, who, "question")


def answer(client: TestClient, who: dict[str, str], card: dict[str, Any], **body: Any) -> Any:
    body.setdefault("values", [])
    return client.post(f"/repos/app/session/questions/{card['id']}/answer", json=body, headers=who)


def fidelity(client: TestClient, who: dict[str, str]) -> str:
    """A Fidelity Consolidation run, paused asking its questions; its run id."""
    ok(client.post("/repos/app/consolidation", json={}, headers=who), 202)
    run_id = until(lambda: runs(client, "consolidation") and runs(client, "consolidation")[-1].id)
    wait(client, who, run_id, "paused")
    return str(run_id)


def card_for(client: TestClient, who: dict[str, str], qid: str) -> dict[str, Any]:
    return until(
        lambda: next((c for c in cards(client, who) if c["payload"]["question_id"] == qid), None)
    )


# ------------------------------------------------------------------ brainstorming cards


def test_single_choice_answer_posts_message_and_starts_turn(
    client: TestClient, fake: FakeEngine, ana: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    card = cards(client, ana)[-1]
    assert card["payload"]["source"] == "brainstorming" and card["payload"]["answer"] is None

    done = ok(answer(client, ana, card, values=["sqlite"]))["item"]
    assert done["payload"]["answer"]["values"] == ["sqlite"]
    assert done["payload"]["answer"]["by"] == "Ana"
    wait_turn(client, ana, run_id, 2)
    sent = [m for m in items(client, ana, "message") if m["payload"]["text"] == "sqlite"]
    assert [(m["by"], m["payload"]["delivery"]) for m in sent] == [("Ana", "sent")]
    assert "sqlite" in prompts(fake)[-1]
    rows = audit.query(db_of(client), repo_ids=None, action="session_answer")
    assert [r.actor_name for r in rows] == ["Ana"]


def test_multiple_choice_answer_joins_values(
    client: TestClient, scripts: Scripts, ana: dict[str, str]
) -> None:
    scripts.select = "multiple"
    run_id = opened(client, ana)
    card = cards(client, ana)[-1]
    assert card["payload"]["select"] == "multiple"
    ok(answer(client, ana, card, values=["sqlite", "files"], other="and a cache"))
    wait_turn(client, ana, run_id, 2)
    texts = [m["payload"]["text"] for m in items(client, ana, "message")]
    assert "sqlite; files; and a cache" in texts


def test_invalid_value_is_422(client: TestClient, scripts: Scripts, ana: dict[str, str]) -> None:
    opened(client, ana)
    card = cards(client, ana)[-1]
    assert answer(client, ana, card, values=["oracle"]).status_code == 422
    assert "Not an option: oracle" in answer(client, ana, card, values=["oracle"]).json()["detail"]
    assert answer(client, ana, card).status_code == 422  # nothing chosen
    assert answer(client, ana, card, values=["sqlite", "files"]).status_code == 422  # single
    assert cards(client, ana)[-1]["payload"]["answer"] is None


def test_answering_an_obsolete_card_is_409(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    opened(client, ana)
    card = cards(client, ana)[-1]
    row = store.get(db_of(client), SessionItem, card["id"])
    assert row is not None
    sessions.update_payload(db_of(client), row, obsolete=True)
    assert answer(client, ana, card, values=["sqlite"]).status_code == 409


def test_answered_card_is_409_and_seen_by_a_teammate(
    client: TestClient, ana: dict[str, str], rui: dict[str, str]
) -> None:
    run_id = opened(client, ana)
    card = cards(client, ana)[-1]
    ok(answer(client, ana, card, values=["files"]))
    wait_turn(client, ana, run_id, 2)
    assert answer(client, rui, card, values=["sqlite"]).status_code == 409
    seen = cards(client, rui)[-1]
    assert seen["payload"]["answer"]["by"] == "Ana"  # test_teammate_sees_answered_card


def test_unknown_or_not_a_question_is_404(client: TestClient, ana: dict[str, str]) -> None:
    opened(client, ana)
    message = items(client, ana, "message")[0]
    assert answer(client, ana, message, values=["x"]).status_code == 404
    assert answer(client, ana, {"id": "nope"}, values=["x"]).status_code == 404


# ------------------------------------------------------------------ fidelity cards


def test_fidelity_card_answer_records_but_waits_for_last_blocking(
    client: TestClient, ana: dict[str, str], admin: dict[str, str], carol: dict[str, str]
) -> None:
    run_id = fidelity(client, admin)
    first = card_for(client, ana, "Q-001")
    second = card_for(client, ana, "Q-003")
    payload = first["payload"]
    assert (payload["source"], payload["select"], payload["required"]) == ("fidelity", "text", True)
    assert payload["recommended"] == ["3"] and payload["allow_other"] is True
    assert second["payload"]["select"] == "single"
    assert card_for(client, ana, "Q-009")["payload"]["required"] is False

    got = ok(answer(client, ana, first, other="3"))
    assert got["resumed_run"] is None
    assert got["item"]["payload"]["answer"] == {
        "values": [],
        "other": "3",
        "by": "Ana",
        "at": got["item"]["payload"]["answer"]["at"],
    }
    assert wait(client, ana, run_id, "paused")["status"] == "paused"
    pending = ok(client.get("/repos/app/consolidation/questions", headers=ana))
    assert [q["id"] for q in pending] == ["Q-003", "Q-009"]
    # a value outside the options of a closed question is not an option of the card
    assert answer(client, ana, second, values=["oracle"]).status_code == 422


def test_last_fidelity_answer_resumes_run(
    client: TestClient, ana: dict[str, str], admin: dict[str, str]
) -> None:
    run_id = fidelity(client, admin)
    ok(answer(client, ana, card_for(client, ana, "Q-001"), other="3"))
    last = ok(answer(client, ana, card_for(client, ana, "Q-003"), values=["pg"]))
    assert last["resumed_run"] == run_id  # the approval does not hold the run
    wait(client, ana, run_id, "paused", "completed")
    asked = card_for(client, ana, "Q-001")  # still one card per question
    assert asked["payload"]["answer"]["other"] == "3"
    pending = ok(client.get("/repos/app/consolidation/questions", headers=ana))
    assert "Q-003" not in [q["id"] for q in pending]


def test_approval_card_needs_approver_role(
    client: TestClient, ana: dict[str, str], admin: dict[str, str], carol: dict[str, str]
) -> None:
    fidelity(client, admin)
    card = card_for(client, ana, "Q-009")
    assert card["payload"]["approver"] == "Carol"
    refused = answer(client, ana, card, values=["approve"])
    assert refused.status_code == 403
    assert cards_answer(client, ana, "Q-009") is None
    ok(answer(client, carol, card, values=["approve"]))
    assert cards_answer(client, ana, "Q-009")["by"] == "Carol"


def cards_answer(client: TestClient, who: dict[str, str], qid: str) -> dict[str, Any] | None:
    found = next(c for c in cards(client, who) if c["payload"]["question_id"] == qid)
    answered: dict[str, Any] | None = found["payload"]["answer"]
    return answered


def test_fidelity_obsolete_question_marks_its_card(
    client: TestClient, ana: dict[str, str], admin: dict[str, str]
) -> None:
    server = client.app.state.server  # type: ignore[attr-defined]
    fidelity(client, admin)
    first = card_for(client, ana, "Q-001")
    assert first["payload"]["obsolete"] is False
    repo = registry.get_repo(server.db, "app")
    where = consolidation.workdir(server.home, repo, "consolidation")
    assert where is not None
    path = where / consolidation.QUESTIONS_PATH
    data = yaml.safe_load(path.read_text())
    for q in data["questions"]:
        if q["id"] == "Q-001":
            q["obsolete"] = True
    path.write_text(yaml.safe_dump(data))
    ok(answer(client, ana, card_for(client, ana, "Q-003"), values=["pg"]))  # resumes; pauses
    until(lambda: card_for(client, ana, "Q-001")["payload"]["obsolete"])
    assert answer(client, ana, first, other="3").status_code == 409


def test_closed_multiple_fidelity_card_takes_two_values(
    client: TestClient, scripts: Scripts, ana: dict[str, str], admin: dict[str, str]
) -> None:
    scripts.multi = True
    fidelity(client, admin)
    card = card_for(client, ana, "Q-004")
    assert card["payload"]["select"] == "multiple" and card["payload"]["allow_other"] is False
    assert answer(client, ana, card, values=["x", "w"]).status_code == 422
    got = ok(answer(client, ana, card, values=["x", "z"]))
    assert got["item"]["payload"]["answer"]["values"] == ["x", "z"]
    server = client.app.state.server  # type: ignore[attr-defined]
    recorded = consolidation.question_list(
        server.home, registry.get_repo(server.db, "app"), "consolidation", include_answered=True
    )
    assert next(q for q in recorded if q.id == "Q-004").answer == "x; z"
