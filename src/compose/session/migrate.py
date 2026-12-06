"""One-time migration of existing brainstorming conversations into archived sessions.

Before foundation sessions, a brainstorming lived only in its runs. Each repo with brainstorming
runs and no migrated session gets one ``archived`` (read-only) session holding those
conversations, one chapter per restore lineage, oldest first. It never becomes the active
session. A session the repo already has (the CLI's runs post into one) doesn't count: only
a migrated one, known by its chapters' ``<run>:chapter`` keys.
"""

from __future__ import annotations

import logging
from typing import Any

from compose.core import store
from compose.core.db import Database, utcnow
from compose.core.home import Home
from compose.core.ids import new_id
from compose.core.models import Repo, Run
from compose.session.blocks import parse_reply
from compose.session.models import FoundationSession, ItemKind, Phase, SessionItem, SessionStatus
from compose.tracking.views import conversation_lineage, conversation_lineage_runs

log = logging.getLogger(__name__)

# v2: the first version skipped a repo with any session, so it runs again where that ran
MARKER = "brainstorming_history_migrated.v2"


def _done(db: Database) -> bool:
    return db.execute("SELECT 1 FROM meta WHERE key = ?", (MARKER,)).fetchone() is not None


def _mark(db: Database) -> None:
    db.execute(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING",
        (MARKER, utcnow().isoformat()),
    )


def migrate_brainstorming_history(db: Database, home: Home) -> int:
    """Archive each repo's brainstorming history as one session; returns sessions created.
    Runs once (a ``meta`` row); a repo that fails is logged and retried next start."""
    if _done(db):
        return 0
    created = 0
    failed = False
    for repo in store.select(db, Repo, order_by="created_at, id"):
        try:
            created += _migrate_repo(db, home, repo)
        except Exception:
            failed = True
            log.exception("could not migrate brainstorming history of repo %s", repo.name)
    if not failed:
        _mark(db)
    return created


def _chapters(db: Database, repo: Repo) -> list[list[Run]]:
    """The conversations of the repo's brainstorming runs, one per restore lineage (its newest
    run's ancestry), ordered by when each began."""
    runs = store.select(
        db,
        Run,
        "repo_id = ? AND workflow_id = 'brainstorming' AND parent_run_id IS NULL",
        (repo.id,),
    )
    restored = {r.restored_from_run_id for r in runs if r.restored_from_run_id}
    lineages = [conversation_lineage_runs(db, r) for r in runs if r.id not in restored]
    lineages.sort(key=lambda lineage: (lineage[0].created_at, lineage[0].id))
    return lineages


def _migrated(db: Database, repo: Repo) -> bool:
    """Whether the repo already has a migrated session (its chapters are keyed by run)."""
    row = db.execute(
        "SELECT 1 FROM session_items i JOIN foundation_sessions s ON s.id = i.session_id "
        "WHERE s.repo_id = ? AND i.kind = ? AND i.key LIKE '%:chapter' LIMIT 1",
        (repo.id, ItemKind.CHAPTER_STARTED.value),
    ).fetchone()
    return row is not None


def _migrate_repo(db: Database, home: Home, repo: Repo) -> int:
    if _migrated(db, repo):
        return 0
    seen: set[tuple[Any, ...]] = set()
    chapters: list[tuple[Run, Run, list[dict[str, Any]]]] = []
    for lineage in _chapters(db, repo):
        newest = lineage[-1]
        said = []
        for message in conversation_lineage(db, home, newest):
            if message["from"] == "compose":  # a format fix, not part of the conversation
                continue
            identity = (message.get("turn"), message["from"], message.get("at"), message["text"])
            if identity not in seen:  # a branch repeats the ancestry it shares
                seen.add(identity)
                said.append(message)
        if said:
            chapters.append((lineage[0], newest, said))
    if not chapters:
        return 0
    with db.transaction():
        session = store.insert(
            db,
            FoundationSession(
                id=new_id("ses"),
                repo_id=repo.id,
                status=SessionStatus.ARCHIVED,
                created_at=chapters[0][0].created_at,
                archived_at=utcnow(),
            ),
        )
        seq = 0

        def add(
            chapter: int, kind: ItemKind, payload: dict[str, Any], key: str, **fields: Any
        ) -> None:
            nonlocal seq
            seq += 1
            store.insert(
                db,
                SessionItem(
                    id=new_id("itm"),
                    session_id=session.id,
                    seq=seq,
                    chapter=chapter,
                    kind=kind,
                    key=key,
                    payload=payload,
                    **fields,
                ),
            )

        for number, (first, newest, said) in enumerate(chapters, 1):
            add(
                number,
                ItemKind.CHAPTER_STARTED,
                {"phase": Phase.BRAINSTORMING.value},
                f"{newest.id}:chapter",
                at=first.created_at,
                run_id=newest.id,
            )
            for index, message in enumerate(said, 1):
                key = f"{newest.id}:{index}"
                at = {"at": message["at"]} if message.get("at") else {}
                if message["from"] == "person":
                    payload = {"text": message["text"] or "", "attachments": [], "delivery": "sent"}
                    add(
                        number,
                        ItemKind.MESSAGE,
                        payload,
                        key,
                        by=message.get("by"),
                        run_id=newest.id,
                        **at,
                    )
                else:
                    prose = parse_reply(message["text"] or "")[0]
                    add(number, ItemKind.REPLY, {"text": prose}, key, run_id=newest.id, **at)
        db.execute("UPDATE foundation_sessions SET version = ? WHERE id = ?", (seq, session.id))
    return 1
