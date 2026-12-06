"""Persistence for foundation sessions: one active session per repo, append-only items."""

from __future__ import annotations

import json
from typing import Any

from compose.core import store
from compose.core.db import Database, IntegrityError, utcnow
from compose.core.ids import new_id
from compose.core.models import Repo
from compose.session.models import FoundationSession, ItemKind, Phase, SessionItem, SessionStatus


def _active(db: Database, repo_id: str) -> FoundationSession | None:
    found = store.select(db, FoundationSession, "repo_id = ? AND status = 'active'", (repo_id,))
    return found[0] if found else None


def _new_session(repo_id: str, by: str | None) -> FoundationSession:
    return FoundationSession(id=new_id("ses"), repo_id=repo_id, created_by=by)


def active_session(
    db: Database, repo: Repo, *, create: bool = True, by: str | None = None
) -> FoundationSession | None:
    """The repo's active session; created on first read unless ``create`` is False."""
    found = _active(db, repo.id)
    if found is not None or not create:
        return found
    try:
        with db.transaction():
            return store.insert(db, _new_session(repo.id, by))
    except IntegrityError:  # another writer created it first
        return _active(db, repo.id)


def current_chapter(db: Database, session_id: str) -> tuple[int, Phase | None]:
    """The chapter number (count of ``chapter_started`` items) and the latest chapter's phase."""
    rows = db.execute(
        "SELECT payload_json FROM session_items WHERE session_id = ? AND kind = ? ORDER BY seq",
        (session_id, ItemKind.CHAPTER_STARTED.value),
    ).fetchall()
    if not rows:
        return 0, None
    phase = json.loads(rows[-1][0]).get("phase")
    return len(rows), Phase(phase) if phase else None


def append(
    db: Database,
    session: FoundationSession,
    kind: ItemKind,
    payload: dict[str, Any],
    *,
    by: str | None = None,
    run_id: str | None = None,
    key: str | None = None,
    chapter: int | None = None,
) -> SessionItem:
    """Add an item at the next ``seq`` and bump the session version. Appending with a ``key``
    already in the session returns the existing item untouched."""
    with db.transaction():
        if key is not None:
            existing = store.select(
                db, SessionItem, "session_id = ? AND key = ?", (session.id, key)
            )
            if existing:
                return existing[0]
        if chapter is None:
            chapter = current_chapter(db, session.id)[0]
            if kind is ItemKind.CHAPTER_STARTED:
                chapter += 1
        row = db.execute(
            "SELECT COALESCE(MAX(seq), 0) FROM session_items WHERE session_id = ?", (session.id,)
        ).fetchone()
        item = store.insert(
            db,
            SessionItem(
                id=new_id("itm"),
                session_id=session.id,
                seq=int(row[0]) + 1,
                chapter=chapter,
                kind=kind,
                by=by,
                run_id=run_id,
                key=key,
                payload=payload,
            ),
        )
        _bump(db, session)
    return item


def _bump(db: Database, session: FoundationSession) -> None:
    db.execute("UPDATE foundation_sessions SET version = version + 1 WHERE id = ?", (session.id,))
    row = db.execute(
        "SELECT version FROM foundation_sessions WHERE id = ?", (session.id,)
    ).fetchone()
    session.version = int(row[0])


def update_payload(db: Database, item: SessionItem, **changes: Any) -> SessionItem:
    """Merge ``changes`` into the item's payload and bump its session's version."""
    with db.transaction():
        current = store.get(db, SessionItem, item.id)
        if current is None:
            raise LookupError(f"session item {item.id!r} not found")
        current.payload = {**current.payload, **changes}
        store.update(db, current)
        session = store.get(db, FoundationSession, current.session_id)
        if session is not None:
            _bump(db, session)
    return current


def items(
    db: Database,
    session_id: str,
    *,
    before_seq: int | None = None,
    after_seq: int | None = None,
    limit: int = 200,
) -> list[SessionItem]:
    """Items in ascending ``seq``. With ``before_seq`` the latest ``limit`` items before it."""
    where, params = "session_id = ?", [session_id]
    if after_seq is not None:
        where += " AND seq > ?"
        params.append(after_seq)
    if before_seq is not None:
        where += " AND seq < ?"
        params.append(before_seq)
    if before_seq is not None and after_seq is None:
        newest = store.select(
            db, SessionItem, where, params, order_by=f"seq DESC LIMIT {int(limit)}"
        )
        return newest[::-1]
    return store.select(db, SessionItem, where, params, order_by=f"seq ASC LIMIT {int(limit)}")


def _cancel_queued(db: Database, session: FoundationSession) -> None:
    """Take the session's queued messages out of the queue (``delivery: cancelled``): an
    archived session delivers nothing, and a restored one doesn't send old ones on."""
    queued = store.select(
        db,
        SessionItem,
        "session_id = ? AND kind = ? AND json_extract(payload_json, '$.delivery') = 'queued'",
        (session.id, ItemKind.MESSAGE.value),
    )
    for item in queued:
        item.payload = {**item.payload, "delivery": "cancelled"}
        store.update(db, item)
    if queued:
        _bump(db, session)


def _archive(db: Database, session: FoundationSession) -> None:
    _cancel_queued(db, session)
    session.status = SessionStatus.ARCHIVED
    session.archived_at = utcnow()
    store.update(db, session)


def archive_and_create(db: Database, repo: Repo, by: str | None) -> FoundationSession:
    """Archive the repo's active session (its items stay readable, its queued messages are
    cancelled) and start a fresh one."""
    with db.transaction():
        old = _active(db, repo.id)
        if old is not None:
            _archive(db, old)
        return store.insert(db, _new_session(repo.id, by))


def restore(db: Database, repo: Repo, session_id: str) -> FoundationSession:
    """Make an archived session of the repo active again (its own record, not a copy) and
    archive the active one (its queued messages cancelled, as any still queued in the restored
    one); ``restored_from`` names the session it replaced."""
    with db.transaction():
        chosen = store.get(db, FoundationSession, session_id)
        if chosen is None or chosen.repo_id != repo.id:
            raise LookupError(f"session {session_id!r} not found")
        old = _active(db, repo.id)
        if old is not None and old.id == chosen.id:
            return chosen
        if old is not None:
            _archive(db, old)
        _cancel_queued(db, chosen)
        chosen.status = SessionStatus.ACTIVE
        chosen.archived_at = None
        chosen.restored_from = old.id if old is not None else None
        store.update(db, chosen)
        _bump(db, chosen)
    return chosen
