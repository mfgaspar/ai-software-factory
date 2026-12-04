# ruff: noqa: F811  (the imported fixtures are used as test arguments)
"""Dashboard counts, spend, who is asked, the sample backlog, import and placeholder scores."""

from __future__ import annotations

from collections.abc import Callable
from contextlib import nullcontext
from datetime import timedelta

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from compose.access import audit
from compose.core import store
from compose.core.config import SAMPLE_DATA_ENV, BacklogHook
from compose.core.db import utcnow
from compose.core.models import Run, StepExec
from compose.workitems import backlog_hooks, samples
from tests.unit.oidc_helpers import FakeIssuer
from tests.unit.test_api_access import db_of, grant, ok, uid
from tests.unit.test_api_work_items import (  # noqa: F401  (fixtures)
    BASE,
    GATED,
    NEW,
    admin,
    client,
    install,
    issuer,
    make_client,
    repo,
    status_of,
)

STATUS_NAMES = {"pending", "started", "stopped", "needs_attention", "completed", "buggy"}


def test_backlog_web_hook_requires_https_without_embedded_credentials() -> None:
    config = {
        "id": "planning",
        "name": "Planning API",
        "fields": {"source_key": "id", "title": "title", "type": "type", "spec": "description"},
    }
    with pytest.raises(ValidationError):
        BacklogHook(**config, url="http://planning.example.test/issues")
    with pytest.raises(ValidationError):
        BacklogHook(**config, url="https://user:secret@planning.example.test/issues")


@pytest.fixture(autouse=True)
def sample_data(monkeypatch: pytest.MonkeyPatch) -> None:
    """The backlog, import and scores here are sample data: the server serves it."""
    monkeypatch.setenv(SAMPLE_DATA_ENV, "1")


def test_counts_zero_filled_and_split(client: TestClient, repo: str, admin: dict[str, str]) -> None:
    empty = ok(client.get("/repos/app/dashboard", headers=admin))
    assert set(empty["counts"]) == STATUS_NAMES
    assert all(c == {"total": 0, "features": 0, "bugs": 0} for c in empty["counts"].values())
    ok(client.post(BASE, json=NEW, headers=admin), 201)
    ok(client.post(BASE, json={**NEW, "type": "bug", "title": "Crash"}, headers=admin), 201)
    ok(client.post(BASE, json={**NEW, "start": True}, headers=admin), 201)
    status_of(client, admin, "CB-3", "completed")
    counts = ok(client.get("/repos/app/dashboard", headers=admin))["counts"]
    assert counts["pending"] == {"total": 2, "features": 1, "bugs": 1}
    assert counts["completed"] == {"total": 1, "features": 1, "bugs": 0}
    assert counts["buggy"]["total"] == 0


def test_spend_in_window(client: TestClient, repo: str, admin: dict[str, str]) -> None:
    ok(client.post(BASE, json={**NEW, "start": True}, headers=admin), 201)
    item = status_of(client, admin, "CB-1", "completed")
    db = db_of(client)
    run = store.get(db, Run, item["run_id"])
    assert run is not None
    step = store.select(db, StepExec, "run_id = ?", (run.id,))[0]
    step.cost_usd = 1.25
    store.update(db, step)
    now = utcnow()
    inside = ok(client.get("/repos/app/dashboard", headers=admin))
    assert inside["spend_usd"] == 1.25
    before = {
        "since": (now - timedelta(days=9)).isoformat(),
        "until": (now - timedelta(days=2)).isoformat(),
    }
    assert ok(client.get("/dashboard", params=before, headers=admin))["spend_usd"] == 0.0


def test_attention_only_for_my_role(
    client: TestClient,
    repo: str,
    issuer: FakeIssuer,
    admin: dict[str, str],
    install: Callable[[str], None],
) -> None:
    install(GATED)
    bob = grant(client, issuer, admin, "bob", "member")
    lead = grant(client, issuer, admin, "tina", "tech_lead")
    ok(client.post(BASE, json={**NEW, "start": True}, headers=admin), 201)
    status_of(client, admin, "CB-1", "needs_attention")
    # a refused start (a bug with no test command) waits for nobody in particular
    ok(client.post(BASE, json={**NEW, "type": "bug", "start_mode": "auto"}, headers=admin), 201)
    status_of(client, admin, "CB-2", "needs_attention")

    def keys(headers: dict[str, str]) -> list[str]:
        shown = ok(client.get("/repos/app/dashboard", headers=headers))["attention"]
        return sorted(i["key"] for i in shown)

    assert keys(admin) == ["CB-1", "CB-2"]
    assert keys(lead) == ["CB-1", "CB-2"]
    assert keys(bob) == ["CB-2"]
    stranger = {"Authorization": "Bearer " + issuer.token("eve", email="e@example.com", name="Eve")}
    assert keys(stranger) == []


def test_all_repos_dashboard(client: TestClient, repo: str, admin: dict[str, str]) -> None:
    ok(client.post(BASE, json=NEW, headers=admin), 201)
    everything = ok(client.get("/dashboard", headers=admin))
    assert everything["counts"]["pending"]["total"] == 1
    assert set(everything) == {"counts", "spend_usd", "attention"}


def test_backlog_sample_flagged(client: TestClient, repo: str, admin: dict[str, str]) -> None:
    for provider in ("jira", "azure_devops", "github"):
        shown = ok(client.get("/repos/app/backlog", params={"provider": provider}, headers=admin))
        assert shown["sample"] is True and shown["connected"] is False  # nothing is connected
        assert shown["provider"] == provider and shown["board"] == "APP-ENG"
        assert 4 <= len(shown["items"]) <= 6
        assert set(shown["items"][0]) == {
            "source_key", "title", "type", "workflow", "engine", "spec",
        }  # fmt: skip
    bad = client.get("/repos/app/backlog", params={"provider": "trello"}, headers=admin)
    assert bad.status_code == 422


def test_import_creates_items_with_source(
    client: TestClient, repo: str, issuer: FakeIssuer, admin: dict[str, str]
) -> None:
    bob = grant(client, issuer, admin, "bob", "member")
    body = {"provider": "jira", "source_keys": ["ENG-101", "ENG-103"], "start_mode": "auto"}
    made = ok(client.post(f"{BASE}/import", json=body, headers=bob), 201)
    assert [(i["key"], i["source"], i["source_key"]) for i in made] == [
        ("CB-1", "jira", "ENG-101"),
        ("CB-2", "jira", "ENG-103"),
    ]
    assert made[1]["type"] == "bug" and made[0]["start_mode"] == "auto"
    rows = audit.query(db_of(client), repo_ids=None, action="work_item_import")
    assert len(rows) == 1
    assert rows[0].detail == {"provider": "jira", "source_keys": ["ENG-101", "ENG-103"]}
    for item, key in (("CB-1", "ENG-101"), ("CB-2", "ENG-103")):
        detail = ok(client.get(f"{BASE}/{item}", headers=bob))
        created = [e for e in detail["audit"] if e["action"] == "work_item_create"]
        assert [(e["actor_id"], e["work_item_id"], e["detail"]) for e in created] == [
            (uid("bob"), item, {"source": "jira", "source_key": key, "import": True})
        ]
    eve = {"Authorization": "Bearer " + issuer.token("eve", email="e@example.com", name="Eve")}
    assert client.post(f"{BASE}/import", json=body, headers=eve).status_code == 403


def test_rest_web_hook_lists_fetches_and_imports_features_and_bugs(
    client: TestClient,
    repo: str,
    admin: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    server = client.app.state.server
    server.config.server.backlog_hooks = [
        BacklogHook(
            id="planning",
            name="Planning API",
            url="https://planning.example.test/api/issues",
            token_env="PLANNING_API_TOKEN",
            items_path="issues",
            fields={"source_key": "key", "title": "summary", "type": "kind", "spec": "details"},
        )
    ]
    monkeypatch.setenv("PLANNING_API_TOKEN", "test-token")
    requests: list[dict[str, str]] = []
    payload = {
        "issues": [
            {"key": "PLN-1", "summary": "Ship export", "kind": "Feature", "details": "Export CSV"},
            {"key": "PLN-2", "summary": "Fix checkout", "kind": "Bug", "details": "Avoid a crash"},
        ]
    }

    def stream(
        method: str,
        url: str,
        *,
        headers: dict[str, str],
        follow_redirects: bool,
        timeout: int,
    ):
        requests.append(
            {
                "url": url,
                "authorization": headers["Authorization"],
                "method": method,
                "follow_redirects": str(follow_redirects),
                "timeout": str(timeout),
            }
        )
        return nullcontext(
            httpx.Response(200, json=payload, request=httpx.Request("GET", url))
        )

    monkeypatch.setattr(backlog_hooks.httpx, "stream", stream)
    sources = ok(client.get(f"/repos/{repo}/backlog/providers", headers=admin))
    assert [source["id"] for source in sources] == [
        "jira", "azure_devops", "github", "planning",
    ]
    assert sources[-1] == {
        "id": "planning",
        "name": "Planning API",
        "kind": "webhook",
        "sample": False,
    }
    backlog = ok(
        client.get(f"/repos/{repo}/backlog", params={"provider": "planning"}, headers=admin)
    )
    assert backlog["connected"] and not backlog["sample"]
    assert [(item["source_key"], item["type"]) for item in backlog["items"]] == [
        ("PLN-1", "feature"),
        ("PLN-2", "bug"),
    ]

    made = ok(
        client.post(
            f"{BASE}/import",
            json={"provider": "planning", "source_keys": ["PLN-1", "PLN-2"]},
            headers=admin,
        ),
        201,
    )
    assert [(item["source"], item["source_key"], item["type"]) for item in made] == [
        ("rest", "PLN-1", "feature"),
        ("rest", "PLN-2", "bug"),
    ]
    assert requests and all(call["authorization"] == "Bearer test-token" for call in requests)
    assert all(call["method"] == "GET" and call["follow_redirects"] == "False" for call in requests)


def test_import_unknown_key_422(client: TestClient, repo: str, admin: dict[str, str]) -> None:
    body = {"provider": "github", "source_keys": ["#318", "ENG-101"]}
    refused = client.post(f"{BASE}/import", json=body, headers=admin)
    assert refused.status_code == 422 and "ENG-101" in refused.text
    assert ok(client.get(BASE, headers=admin)) == []  # nothing created
    other = {"provider": "nope", "source_keys": []}
    assert client.post(f"{BASE}/import", json=other, headers=admin).status_code == 422


def test_scores_stable_and_only_when_completed(
    client: TestClient, repo: str, admin: dict[str, str]
) -> None:
    first = samples.scores("CB-7")
    assert first == samples.scores("CB-7") and first["placeholder"] is True
    assert 0 <= first["merge_danger"]["score"] <= 100
    assert first["merge_danger"]["tier"] in {"low", "medium", "high"}
    assert 1 <= first["blast_radius"]["services"] <= 8
    for kind in ("unit", "integration", "e2e", "security_lint"):
        assert set(first["tests"][kind]) == {"passed", "total"}
        assert 1 <= first["tests"][kind]["passed"] == first["tests"][kind]["total"]
    for score in ("merge_danger", "blast_radius", "tests"):
        assert first[score]["placeholder"] is True, score
    ok(client.post(BASE, json=NEW, headers=admin), 201)
    ok(client.post(BASE, json={**NEW, "start": True}, headers=admin), 201)
    assert "scores" not in ok(client.get(f"{BASE}/CB-1", headers=admin))
    done = status_of(client, admin, "CB-2", "completed")
    assert done["scores"] == samples.scores("CB-2")
