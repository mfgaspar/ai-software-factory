"""The dashboard, the sample backlog and importing from it (with sample data on). (No
postponed annotations: FastAPI reads them.)"""

from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from compose.access import audit
from compose.access.principal import Action, require
from compose.api.deps import P, S
from compose.core.db import utcnow
from compose.repos import registry
from compose.workitems import dashboard, samples, service
from compose.workitems.models import StartMode
from compose.workitems.samples import Provider

router = APIRouter(tags=["dashboard"])
NOT_CONNECTED = "No backlog integration is connected"


class Import(BaseModel):
    provider: Provider
    source_keys: list[str] = Field(description="Keys from `GET /repos/{repo}/backlog`.")
    start_mode: StartMode = Field("manual", description="`auto` lets the scheduler start them.")


def _window(since: datetime | None, until: datetime | None) -> tuple[datetime, datetime]:
    """The window as UTC datetimes; by default the last 7 days, ending now."""

    def utc(moment: datetime) -> datetime:
        return moment.replace(tzinfo=UTC) if moment.tzinfo is None else moment.astimezone(UTC)

    end = utc(until) if until is not None else utcnow()
    return (utc(since) if since is not None else end - timedelta(days=7)), end


@router.get("/dashboard")
def all_repos_dashboard(
    server: S, p: P, since: datetime | None = None, until: datetime | None = None
) -> dict[str, Any]:
    """Work item counts per status, spend and the items waiting for the caller, over every
    repo. `since` (inclusive) and `until` (exclusive) default to the last 7 days."""
    start, end = _window(since, until)
    return dashboard.summary(
        server.db, server.home, registry.list_repos(server.db),
        since=start, until=end, principal=p,
    )  # fmt: skip


@router.get("/repos/{repo}/dashboard")
def repo_dashboard(
    repo: str, server: S, p: P, since: datetime | None = None, until: datetime | None = None
) -> dict[str, Any]:
    """The same for one repo."""
    found = registry.get_repo(server.db, repo)
    start, end = _window(since, until)
    return dashboard.summary(
        server.db, server.home, [found], since=start, until=end, principal=p
    )  # fmt: skip


@router.get("/repos/{repo}/backlog")
def backlog(repo: str, provider: Provider, server: S, p: P) -> dict[str, Any]:
    """No integration is connected yet (`connected: false`), so no items. With sample data on
    (`compose serve --sample-data`), a **sample** backlog (`"sample": true`): fixed items,
    nothing is read from the provider."""
    found = registry.get_repo(server.db, repo)
    if not server.config.server.sample_data:
        return samples.not_connected(provider, found.name)
    return samples.backlog(provider, found.name)


@router.post(
    "/repos/{repo}/work-items/import",
    status_code=201,
    responses={409: {"description": f"{NOT_CONNECTED} (sample data is off)."}},
)
def import_items(repo: str, body: Import, server: S, p: P) -> list[dict[str, Any]]:
    """Create work items from keys of the sample backlog (`source` is the provider,
    `source_key` the key). An unknown key is 422 and nothing is created; without sample
    data, 409."""
    found = registry.get_repo(server.db, repo)
    require(server.db, p, Action.WORK, found)
    if not server.config.server.sample_data:
        raise HTTPException(409, NOT_CONNECTED)
    available = {i["source_key"]: i for i in samples.backlog(body.provider, found.name)["items"]}
    keys = list(dict.fromkeys(body.source_keys))
    unknown = [k for k in keys if k not in available]
    if unknown:
        raise HTTPException(422, f"Not in the {body.provider} backlog: {', '.join(unknown)}")
    created = [
        service.create(
            server.db, found, by=p.name, type=available[k]["type"], title=available[k]["title"],
            spec=available[k]["spec"], engine=available[k]["engine"],
            start_mode=body.start_mode, source=body.provider, source_key=k,
        )
        for k in keys
    ]  # fmt: skip
    for item in created:  # each item's own trail shows how it was made
        audit.record(
            server.db, actor_id=p.id, actor_name=p.name, action="work_item_create",
            repo_id=found.id, work_item_id=item.id,
            detail={"source": item.source, "source_key": item.source_key, "import": True},
        )  # fmt: skip
    audit.record(
        server.db, actor_id=p.id, actor_name=p.name, action="work_item_import",
        repo_id=found.id, detail={"provider": body.provider, "source_keys": keys},
    )  # fmt: skip
    server.scheduler.wake()
    return [service.view(server.db, server.home, c, sample_data=True) for c in created]
