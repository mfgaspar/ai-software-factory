from __future__ import annotations

from pathlib import Path

import pytest

from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo
from compose.grill import documents, store
from compose.grill.models import GrillSession
from compose.repos import git, registry


def _repo(db: Database, home: Home, git_repo: Path) -> Repo:
    return registry.add_repo(db, home, str(git_repo))


def _session(
    db: Database, home: Home, repo: Repo, git_repo: Path
) -> GrillSession:
    session_id = "grill_document_test"
    branch = f"fidelity-foundation/{session_id}"
    worktree = home.worktrees / repo.name / "grill" / session_id
    git.create_branch(git_repo, branch, "main")
    git.worktree_add(git_repo, worktree, branch)
    return store.create_session(
        db,
        repo,
        session_id=session_id,
        by="Root",
        intention="Build a project",
        preset="minimum",
        engine="copilot",
        model="test",
        branch=branch,
        worktree_path=str(worktree),
    )


def test_documents_read_committed_default_branch_when_no_session_exists(
    db: Database, home: Home, git_repo: Path
) -> None:
    repo = _repo(db, home, git_repo)
    target = git_repo / ".fidelity" / "goal" / "problem.md"
    target.parent.mkdir(parents=True)
    target.write_text("# Committed problem\n")
    git.git(git_repo, "add", ".fidelity/goal/problem.md")
    git.git(git_repo, "commit", "-m", "add foundation document")

    listed = documents.list_documents(home, repo)
    content = documents.read_document(home, repo, ".fidelity/goal/problem.md")

    assert listed["source"] == "default_branch"
    assert [item["path"] for item in listed["documents"]] == [
        ".fidelity/goal/problem.md"
    ]
    assert content is not None
    assert content.text == "# Committed problem\n"


def test_documents_refresh_from_the_session_worktree(
    db: Database, home: Home, git_repo: Path
) -> None:
    repo = _repo(db, home, git_repo)
    session = _session(db, home, repo, git_repo)
    target = Path(session.worktree_path) / ".fidelity" / "goal" / "requirements.md"
    target.parent.mkdir(parents=True)
    target.write_text("# Live requirements\n")

    listed = documents.list_documents(home, repo, session)
    content = documents.read_document(
        home, repo, ".fidelity/goal/requirements.md", session
    )

    assert listed["source"] == "worktree"
    assert [item["path"] for item in listed["documents"]] == [
        ".fidelity/goal/requirements.md"
    ]
    assert content is not None
    assert content.text == "# Live requirements\n"


@pytest.mark.parametrize("path", ["goal/problem.md", ".fidelity/../outside.md", "/.fidelity/a.md"])
def test_documents_reject_paths_outside_fidelity(
    db: Database, home: Home, git_repo: Path, path: str
) -> None:
    repo = _repo(db, home, git_repo)
    with pytest.raises(ValueError):
        documents.read_document(home, repo, path)
