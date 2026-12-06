"""The header state of a foundation session: what the page's top bar shows."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal, TypedDict

from compose.consolidation.memory import published_documents
from compose.consolidation.service import BRAINSTORMING
from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.session import store as sessions
from compose.session.models import FoundationSession, ItemKind, Phase

FOUNDATION_WORKFLOWS = (BRAINSTORMING, "consolidation", "consolidation-validate")
State = Literal["idle", "working", "waiting_for_you", "done", "failed"]


class HeaderState(TypedDict):
    chapter: Phase | None
    state: State
    activity_label: str | None
    queued: int
    starting_point: Literal["new_project", "existing_project"]
    published_documents: int
    documents: list[dict[str, str]]


def _waiting_on_you(db: Database, session_id: str) -> bool:
    row = db.execute(
        "SELECT kind, payload_json FROM session_items WHERE session_id = ? AND kind IN (?, ?) "
        "ORDER BY seq DESC LIMIT 1",
        (session_id, ItemKind.QUESTION.value, ItemKind.HANDOFF.value),
    ).fetchone()
    if row is None:
        return False
    payload = json.loads(row[1])
    if row[0] == ItemKind.QUESTION.value:
        return payload.get("answer") is None and not payload.get("obsolete")
    return payload.get("decision") is None


def _documents(db: Database, session_id: str) -> list[dict[str, str]]:
    rows = db.execute(
        "SELECT payload_json FROM session_items WHERE session_id = ? AND kind = ? "
        "ORDER BY seq DESC",
        (session_id, ItemKind.CHAPTER_STARTED.value),
    ).fetchall()
    for (raw,) in rows:
        payload = json.loads(raw)
        if payload.get("phase") == Phase.FIDELITY_CONSOLIDATION.value:
            return list(payload.get("documents") or [])
    return []


def _latest_run(db: Database, repo: Repo, session: FoundationSession) -> Run | None:
    """The newest foundation run of the repo with items in this session (a fresh session
    says nothing of the runs of the one before it)."""
    marks = ",".join("?" for _ in FOUNDATION_WORKFLOWS)
    found = store.select(
        db,
        Run,
        "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL "
        f"AND workflow_id IN ({marks}) AND id IN "
        "(SELECT DISTINCT run_id FROM session_items WHERE session_id = ? AND run_id IS NOT NULL)",
        (repo.id, *FOUNDATION_WORKFLOWS, session.id),
        order_by="created_at DESC, id DESC LIMIT 1",
    )
    return found[0] if found else None


def _state(db: Database, repo: Repo, session: FoundationSession) -> State:
    run = _latest_run(db, repo, session)
    if run is not None and run.status in (RunStatus.CREATED, RunStatus.RUNNING):
        return "working"
    if (run is not None and run.status is RunStatus.PAUSED) or _waiting_on_you(db, session.id):
        return "waiting_for_you"
    if run is not None and run.status is RunStatus.FAILED:
        return "failed"
    if run is not None and _failed_after(db, session.id, run.id):
        return "failed"  # done, but what it handed over did not start
    if run is not None and run.status is RunStatus.COMPLETED:
        return "done"
    return "idle"


def _failed_after(db: Database, session_id: str, run_id: str) -> bool:
    """Whether the run's newest status item says something failed after it (a Fidelity
    Review that its handoff's Start could not start)."""
    row = db.execute(
        "SELECT payload_json FROM session_items WHERE session_id = ? AND kind = ? AND run_id = ? "
        "ORDER BY seq DESC LIMIT 1",
        (session_id, ItemKind.RUN_STATUS.value, run_id),
    ).fetchone()
    return row is not None and json.loads(row[0]).get("state") == "failed"


def compute_state(db: Database, home: Home, repo: Repo, session: FoundationSession) -> HeaderState:
    """The header state; ``home`` is accepted for callers that hold it (the checkout is
    ``repo.path``). ``starting_point`` is ``existing_project`` iff a foundation is published."""
    published = published_documents(Path(repo.path))
    activity = _latest_activity_label(db, session.id)
    queued = db.execute(
        "SELECT COUNT(*) FROM session_items WHERE session_id = ? AND kind = ? "
        "AND json_extract(payload_json, '$.delivery') = 'queued'",
        (session.id, ItemKind.MESSAGE.value),
    ).fetchone()
    return HeaderState(
        chapter=sessions.current_chapter(db, session.id)[1],
        state=_state(db, repo, session),
        activity_label=activity,
        queued=int(queued[0]),
        starting_point="existing_project" if published else "new_project",
        published_documents=len(published),
        documents=_documents(db, session.id),
    )


def _latest_activity_label(db: Database, session_id: str) -> str | None:
    row = db.execute(
        "SELECT payload_json FROM session_items WHERE session_id = ? AND kind = ? "
        "AND json_extract(payload_json, '$.state') = 'running' ORDER BY seq DESC LIMIT 1",
        (session_id, ItemKind.ACTIVITY.value),
    ).fetchone()
    return None if row is None else (json.loads(row[0]).get("label") or None)
