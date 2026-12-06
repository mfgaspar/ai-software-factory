"""Existing brainstorming conversations become one archived, read-only session per repo."""

from __future__ import annotations

import pytest

from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.ids import new_id
from compose.core.models import Repo, Run
from compose.runner.state import RunFiles
from compose.session import store as sessions
from compose.session.migrate import migrate_brainstorming_history
from compose.session.models import FoundationSession, ItemKind, Phase, SessionStatus


def make_repo(db: Database, name: str) -> Repo:
    return store.insert(db, Repo(id=new_id("repo"), name=name, path=f"/tmp/{name}"))


def make_run(
    db: Database,
    home: Home,
    repo: Repo,
    said: list[tuple[str, str]],
    *,
    restored_from: Run | None = None,
    workflow: str = "brainstorming",
    day: int = 1,
) -> Run:
    run = store.insert(
        db,
        Run(
            id=new_id("run"),
            repo_id=repo.id,
            workflow_id=workflow,
            workflow_version="1.0.0",
            restored_from_run_id=restored_from.id if restored_from else None,
            created_at=f"2026-01-{day:02d}T10:00:00+00:00",  # type: ignore[arg-type]
        ),
    )
    files = RunFiles(home.run_dir(run.id))
    files.dir.mkdir(parents=True, exist_ok=True)
    for turn, (who, text) in enumerate(said, 1):
        kind = "person_message" if who == "person" else "agent_reply"
        files.append_event(
            {"type": kind, "run_id": run.id, "turn": turn, "text": text, "by": "ann"}
        )
    return run


def archived(db: Database, repo: Repo) -> list[FoundationSession]:
    return store.select(db, FoundationSession, "repo_id = ?", (repo.id,))


def test_migrates_each_repo_into_one_archived_session(db: Database, home: Home) -> None:
    app, api = make_repo(db, "app"), make_repo(db, "api")
    first = make_run(db, home, app, [("person", "hi"), ("agent", "hello")], day=1)
    # a restored run repeats its ancestry's conversation: counted once
    make_run(db, home, app, [("person", "more"), ("agent", "ok")], restored_from=first, day=2)
    make_run(db, home, api, [("person", "an api")], day=3)

    assert migrate_brainstorming_history(db, home) == 2

    [session] = archived(db, app)
    assert session.status is SessionStatus.ARCHIVED
    assert session.archived_at is not None
    got = sessions.items(db, session.id)
    assert [i.kind for i in got] == [
        ItemKind.CHAPTER_STARTED,
        ItemKind.MESSAGE,
        ItemKind.REPLY,
        ItemKind.MESSAGE,
        ItemKind.REPLY,
    ]
    assert got[0].payload["phase"] == Phase.BRAINSTORMING.value
    assert [i.payload["text"] for i in got[1:]] == ["hi", "hello", "more", "ok"]
    assert [i.seq for i in got] == [1, 2, 3, 4, 5]
    assert len({i.key for i in got}) == 5
    assert sessions.active_session(db, app, create=False) is None
    [other] = archived(db, api)
    assert other.status is SessionStatus.ARCHIVED


def test_separate_conversations_are_chapters_in_time_order(db: Database, home: Home) -> None:
    repo = make_repo(db, "app")
    make_run(db, home, repo, [("person", "later")], day=5)
    make_run(db, home, repo, [("person", "earlier")], day=2)
    migrate_brainstorming_history(db, home)
    [session] = archived(db, repo)
    got = sessions.items(db, session.id)
    assert [i.payload.get("text") for i in got if i.kind is ItemKind.MESSAGE] == [
        "earlier",
        "later",
    ]
    assert [i.chapter for i in got] == [1, 1, 2, 2]


def test_migration_runs_once(db: Database, home: Home) -> None:
    repo = make_repo(db, "app")
    make_run(db, home, repo, [("person", "hi")])
    assert migrate_brainstorming_history(db, home) == 1
    assert migrate_brainstorming_history(db, home) == 0
    other = make_repo(db, "later")  # started brainstorming after the migration ran: left alone
    make_run(db, home, other, [("person", "new")])
    assert migrate_brainstorming_history(db, home) == 0
    assert archived(db, other) == []
    assert len(archived(db, repo)) == 1


def test_repo_with_an_active_session_is_still_migrated(db: Database, home: Home) -> None:
    # the CLI's runs post into an active session before the migration ever ran
    repo = make_repo(db, "app")
    make_run(db, home, repo, [("person", "hi")])
    active = sessions.active_session(db, repo)
    assert active is not None
    assert migrate_brainstorming_history(db, home) == 1
    [migrated] = [s for s in archived(db, repo) if s.id != active.id]
    assert migrated.status is SessionStatus.ARCHIVED
    assert [i.payload.get("text") for i in sessions.items(db, migrated.id)] == [None, "hi"]
    assert sessions.items(db, active.id) == []
    fresh = store.get(db, FoundationSession, active.id)
    assert fresh is not None and fresh.status is SessionStatus.ACTIVE


def test_a_repo_already_migrated_is_not_migrated_again(db: Database, home: Home) -> None:
    repo = make_repo(db, "app")
    make_run(db, home, repo, [("person", "hi")])
    assert migrate_brainstorming_history(db, home) == 1
    db.execute("DELETE FROM meta")  # as after the first version of the migration
    assert migrate_brainstorming_history(db, home) == 0
    assert len(archived(db, repo)) == 1


def test_repo_without_brainstorming_sessions_gets_no_session(db: Database, home: Home) -> None:
    repo = make_repo(db, "app")
    make_run(db, home, repo, [("person", "x")], workflow="consolidation")
    make_repo(db, "empty")
    assert migrate_brainstorming_history(db, home) == 0
    assert store.select(db, FoundationSession) == []
    assert archived(db, repo) == []


def test_one_failing_repo_does_not_stop_the_others(
    db: Database, home: Home, monkeypatch: pytest.MonkeyPatch
) -> None:
    bad, good = make_repo(db, "bad"), make_repo(db, "good")
    make_run(db, home, bad, [("person", "x")], day=1)
    make_run(db, home, good, [("person", "y")], day=2)
    from compose.session import migrate

    real = migrate._migrate_repo

    def flaky(db: Database, home: Home, repo: Repo) -> int:
        if repo.name == "bad":
            raise RuntimeError("boom")
        return real(db, home, repo)

    monkeypatch.setattr(migrate, "_migrate_repo", flaky)
    assert migrate_brainstorming_history(db, home) == 1
    assert archived(db, bad) == []
    assert len(archived(db, good)) == 1
    assert db.execute("SELECT 1 FROM meta").fetchone() is None  # not done: retried next start

    monkeypatch.setattr(migrate, "_migrate_repo", real)  # fixed
    assert migrate_brainstorming_history(db, home) == 1
    assert len(archived(db, bad)) == 1
    assert len(archived(db, good)) == 1
    assert db.execute("SELECT 1 FROM meta").fetchone() is not None
    assert migrate_brainstorming_history(db, home) == 0


def test_branched_restores_share_their_ancestry_once(db: Database, home: Home) -> None:
    repo = make_repo(db, "app")
    source = make_run(db, home, repo, [("person", "root"), ("agent", "r")], day=1)
    make_run(db, home, repo, [("person", "left")], restored_from=source, day=2)
    make_run(db, home, repo, [("person", "right")], restored_from=source, day=3)
    assert migrate_brainstorming_history(db, home) == 1
    [session] = archived(db, repo)
    got = sessions.items(db, session.id)
    # the shared ancestry is shown in the first chapter only; each branch adds its own turns
    assert [(i.chapter, i.payload["text"]) for i in got if "text" in i.payload] == [
        (1, "root"),
        (1, "r"),
        (1, "left"),
        (2, "right"),
    ]
    assert len({i.key for i in got}) == len(got)
    assert db.execute("SELECT 1 FROM meta").fetchone() is not None
