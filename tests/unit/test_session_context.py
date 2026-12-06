"""The chapter context a Brainstorm run starts from."""

from __future__ import annotations

from pathlib import Path

import pytest

from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.ids import new_id
from compose.core.models import Repo
from compose.session import store as sessions
from compose.session.delivery import chapter_context
from compose.session.models import FoundationSession, ItemKind


@pytest.fixture
def repo(db: Database, tmp_path: Path) -> Repo:
    root = tmp_path / "app"
    root.mkdir()
    return store.insert(db, Repo(id=new_id("repo"), name="app", path=str(root)))


@pytest.fixture
def session(db: Database, repo: Repo) -> FoundationSession:
    found = sessions.active_session(db, repo)
    assert found is not None
    return found


def publish(repo: Repo) -> None:
    memory = Path(repo.path) / ".compose" / "memory"
    memory.mkdir(parents=True)
    (memory / "constitution.md").write_text("# Constitution\n\nIndex.\n")
    (memory / "prd.md").write_text("---\nstatus: binding\n---\n# Product requirements\n\nText.\n")


def say(db: Database, session: FoundationSession, kind: ItemKind, text: str) -> None:
    sessions.append(db, session, kind, {"text": text}, by="Ana")


def test_chapter_context_new_project(
    db: Database, home: Home, repo: Repo, session: FoundationSession
) -> None:
    text = chapter_context(db, home, repo, session)
    assert "new project" in text.lower()
    assert "Published documents" not in text


def test_chapter_context_existing_project_lists_published_docs(
    db: Database, home: Home, repo: Repo, session: FoundationSession
) -> None:
    publish(repo)
    design = Path(repo.path) / ".clarity" / "design-summary.md"
    design.parent.mkdir()
    design.write_text(
        "---\nstatus: approved\nrevision: 1\napproved_by: Ana\n"
        "approved_at: x\n---\n# App: design summary\n\n- **G-1** Be fast.\n"
    )
    text = chapter_context(db, home, repo, session)
    assert "existing project" in text.lower()
    assert "prd.md: Product requirements" in text
    assert "Be fast." in text


def test_chapter_context_trims_transcript_to_40(
    db: Database, home: Home, repo: Repo, session: FoundationSession
) -> None:
    for number in range(30):
        say(db, session, ItemKind.MESSAGE, f"person {number}")
        say(db, session, ItemKind.REPLY, f"reply {number}")
    card = sessions.append(
        db,
        session,
        ItemKind.QUESTION,
        {"prompt": "Which store?", "answer": {"values": ["sqlite"], "other": None}},
    )
    assert card.seq == 61
    text = chapter_context(db, home, repo, session)
    assert "person 9" not in text and "person 10" in text  # 40 most recent of 60
    assert "reply 29" in text
    assert "Which store?" in text and "sqlite" in text
