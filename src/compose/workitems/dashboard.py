"""The dashboard: work items per status, spend in a window, and what needs *this* person."""

from __future__ import annotations

from datetime import datetime
from typing import Any

from compose.access import members
from compose.access.models import Role
from compose.access.principal import Principal
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo
from compose.tracking import aggregate
from compose.workitems import service
from compose.workitems.status import STATUSES


def _may_act(db: Database, p: Principal, repo: Repo, shown: dict[str, Any]) -> bool:
    """Whether ``p`` holds the role the item waits for. An item that waits for nobody in
    particular (a refused start, a failed run) is for anyone who can work on the repo."""
    if p.is_admin:
        return True
    held = members.role_of(db, p.id, repo.id)
    if held is None:
        return False
    waiting = shown["waiting_for"]
    return held.rank >= Role(waiting["role"] if waiting else Role.MEMBER).rank


def summary(
    db: Database,
    home: Home,
    repos: list[Repo],
    *,
    since: datetime,
    until: datetime,
    principal: Principal,
) -> dict[str, Any]:
    """Counts per status (all seven, zero-filled, split by type), spend in ``[since, until)``
    and the items waiting for ``principal``."""
    counts = {s: {"total": 0, "features": 0, "bugs": 0} for s in (*STATUSES, "archived")}
    attention: list[dict[str, Any]] = []
    spend = 0.0
    for repo in repos:
        spend += aggregate.grand_total(db, repo_id=repo.id, since=since, until=until).cost_usd
        for item in service.items(db, repo.id):
            shown = service.view(db, home, item)
            bucket = counts["archived" if item.archived else shown["status"]]
            bucket["total"] += 1
            bucket["features" if item.type == "feature" else "bugs"] += 1
            if (
                not item.archived
                and shown["status"] == "needs_attention"
                and _may_act(db, principal, repo, shown)
            ):
                attention.append(shown)
    return {"counts": counts, "spend_usd": float(spend), "attention": attention}
