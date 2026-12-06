from __future__ import annotations

import pytest

from compose.core import store
from compose.core.db import Database, IntegrityError
from compose.core.ids import new_id
from compose.core.models import Repo
from compose.session import store as sessions
from compose.session.models import FoundationSession, ItemKind, Phase, SessionStatus


@pytest.fixture
def repo(db: Database) -> Repo:
    return store.insert(db, Repo(id=new_id("repo"), name="demo", path="/tmp/demo"))


def test_first_read_creates_one_active_session(db: Database, repo: Repo) -> None:
    assert sessions.active_session(db, repo, create=False) is None
    first = sessions.active_session(db, repo, by="ann")
    assert first is not None
    assert first.status == SessionStatus.ACTIVE
    assert first.created_by == "ann"
    assert sessions.active_session(db, repo) == first
    assert len(store.select(db, FoundationSession)) == 1


def test_append_orders_by_seq_and_bumps_version(db: Database, repo: Repo) -> None:
    session = sessions.active_session(db, repo)
    assert session is not None
    a = sessions.append(db, session, ItemKind.MESSAGE, {"text": "a"}, by="ann")
    b = sessions.append(db, session, ItemKind.REPLY, {"text": "b"}, run_id="run_1")
    assert (a.seq, b.seq) == (1, 2)
    assert session.version == 2
    updated = sessions.update_payload(db, b, text="b2", extra=1)
    assert updated.payload == {"text": "b2", "extra": 1}
    assert (updated.kind, updated.seq) == (ItemKind.REPLY, 2)
    stored = store.get(db, FoundationSession, session.id)
    assert stored is not None
    assert stored.version == 3
    got = sessions.items(db, session.id)
    assert [i.seq for i in got] == [1, 2]
    assert got[1].payload == {"text": "b2", "extra": 1}
    assert [i.seq for i in sessions.items(db, session.id, after_seq=1)] == [2]
    assert [i.seq for i in sessions.items(db, session.id, before_seq=2)] == [1]
    assert [i.seq for i in sessions.items(db, session.id, limit=1)] == [1]


def test_append_with_same_key_is_idempotent(db: Database, repo: Repo) -> None:
    session = sessions.active_session(db, repo)
    assert session is not None
    first = sessions.append(db, session, ItemKind.ACTIVITY, {"state": "running"}, key="k")
    again = sessions.append(db, session, ItemKind.ACTIVITY, {"state": "other"}, key="k")
    assert again == first
    assert len(sessions.items(db, session.id)) == 1
    assert session.version == 1


def test_chapter_follows_chapter_started_items(db: Database, repo: Repo) -> None:
    session = sessions.active_session(db, repo)
    assert session is not None
    assert sessions.current_chapter(db, session.id) == (0, None)
    before = sessions.append(db, session, ItemKind.MESSAGE, {})
    assert before.chapter == 0
    c1 = sessions.append(db, session, ItemKind.CHAPTER_STARTED, {"phase": "brainstorming"})
    m = sessions.append(db, session, ItemKind.MESSAGE, {})
    c2 = sessions.append(db, session, ItemKind.CHAPTER_STARTED, {"phase": "fidelity_consolidation"})
    pinned = sessions.append(db, session, ItemKind.MESSAGE, {}, chapter=1)
    assert (c1.chapter, m.chapter, c2.chapter, pinned.chapter) == (1, 1, 2, 1)
    assert sessions.current_chapter(db, session.id) == (2, Phase.FIDELITY_CONSOLIDATION)


def test_archive_and_create_keeps_old_items_readable(db: Database, repo: Repo) -> None:
    old = sessions.active_session(db, repo)
    assert old is not None
    sessions.append(db, old, ItemKind.MESSAGE, {"text": "hi"})
    new = sessions.archive_and_create(db, repo, "bob")
    assert new.id != old.id
    assert new.created_by == "bob"
    assert sessions.active_session(db, repo) == new
    archived = store.get(db, FoundationSession, old.id)
    assert archived is not None
    assert archived.status == SessionStatus.ARCHIVED
    assert archived.archived_at is not None
    assert [i.payload for i in sessions.items(db, old.id)] == [{"text": "hi"}]
    assert sessions.items(db, new.id) == []


def test_only_one_active_session_per_repo(db: Database, repo: Repo) -> None:
    assert sessions.active_session(db, repo) is not None
    with pytest.raises(IntegrityError):
        store.insert(db, FoundationSession(id=new_id("ses"), repo_id=repo.id))
