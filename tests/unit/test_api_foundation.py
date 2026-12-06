"""Project foundation reads share the existing Git and run stores."""

from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from compose.api.app import create_app
from compose.consolidation import branch, constitution
from compose.core import store
from compose.core.db import open_database
from compose.core.home import Home
from compose.core.models import Run, RunStatus
from compose.repos import git, registry
from compose.runner.state import RunFiles


def _prepare_foundation_documents(client: TestClient, home: Home, git_repo: Path) -> str:
    assert client.post("/repos", json={"path": str(git_repo), "name": "todo"}).status_code == 201
    with closing(open_database(home)) as db:
        repo = registry.get_repo(db, "todo")
    constitution_path = git_repo / ".compose/memory/constitution.md"
    constitution_path.parent.mkdir(parents=True, exist_ok=True)
    constitution_path.write_text(constitution.marker("published"), encoding="utf-8")
    published_path = git_repo / ".compose/memory/goal/rules.md"
    published_path.parent.mkdir(parents=True, exist_ok=True)
    published_path.write_text("# Published café", encoding="utf-8")
    git.git(git_repo, "add", ".compose")
    git.git(git_repo, "commit", "-m", "Publish foundation documents")
    published_commit = git.rev_parse(git_repo, "HEAD")

    consolidation = branch.ensure_worktree(home, repo) / ".consolidation"
    consolidation.mkdir()
    (consolidation / "idea.md").write_text("# Working café", encoding="utf-8")
    attachment = consolidation / "attachments/source.md"
    attachment.parent.mkdir()
    attachment.write_text("# Attachment", encoding="utf-8")
    return published_commit


def test_working_docs_do_not_replace_published_foundation(home: Home, git_repo: Path) -> None:
    with TestClient(create_app(home)) as client:
        assert (
            client.post("/repos", json={"path": str(git_repo), "name": "todo"}).status_code == 201
        )
        url = "/repos/todo/foundation"
        assert client.get(url).json() == {
            "working": [],
            "published": [],
            "published_commit": None,
        }
        with closing(open_database(home)) as db:
            repo = registry.get_repo(db, "todo")
        for path, text in {
            ".compose/memory/constitution.md": constitution.marker("published"),
            ".compose/memory/goal/rules.md": "# Published rules",
        }.items():
            target = git_repo / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)
        git.git(git_repo, "add", ".compose")
        git.git(git_repo, "commit", "-m", "Publish foundation")
        published_commit = git.rev_parse(git_repo, "HEAD")

        worktree = branch.ensure_worktree(home, repo)
        consolidation = worktree / ".consolidation"
        consolidation.mkdir()
        (consolidation / "design-summary.md").write_text("# Proposed design")
        (consolidation / "verdict.yml").write_text("result: PASS\n")
        (consolidation / "linked.md").symlink_to(git_repo / ".compose/memory/goal/rules.md")
        (worktree / ".compose/memory/goal/rules.md").write_text("# Unmerged rules")
        # A dirty default checkout isn't what feature branches inherit.
        (git_repo / ".compose/memory/goal/rules.md").write_text("# Local edit")

        result = client.get(url).json()
        assert result["working"] == [
            {"path": "design-summary.md", "text": "# Proposed design"},
        ]
        assert result["published_commit"] == published_commit
        assert {"path": "goal/rules.md", "text": "# Published rules"} in result["published"]


def test_history_is_repo_scoped_and_reads_the_selected_run(
    home: Home, git_repo: Path, tmp_path: Path
) -> None:
    with TestClient(create_app(home)) as client:
        assert (
            client.post("/repos", json={"path": str(git_repo), "name": "todo"}).status_code == 201
        )
        with closing(open_database(home)) as db:
            repo = registry.get_repo(db, "todo")
            for day, run_id, workflow in [
                (1, "run_old", "brainstorming"),
                (2, "run_new", "brainstorming"),
                (3, "run_check", "consolidation-validate"),
                (4, "run_build", "automated"),
            ]:
                store.insert(
                    db,
                    Run(
                        id=run_id,
                        repo_id=repo.id,
                        workflow_id=workflow,
                        workflow_version="1",
                        created_at=datetime(2026, 11, day, tzinfo=UTC),
                        status=RunStatus.COMPLETED,
                        restored_from_run_id="run_old" if run_id == "run_new" else None,
                    ),
                )
        for run_id, event in [
            ("run_old", {"type": "agent_reply", "turn": 1, "text": "Earlier decision"}),
            ("run_new", {"type": "agent_reply", "turn": 1, "text": "Later decision"}),
            ("run_check", {"type": "consolidation_verdict", "result": "FAIL"}),
        ]:
            files = RunFiles(home.run_dir(run_id))
            files.create("", {})
            files.append_event(event)

        url = "/repos/todo/foundation/runs"
        assert [(row["id"], row["verdict"]) for row in client.get(url).json()["runs"]] == [
            ("run_check", "FAIL"),
            ("run_new", None),
            ("run_old", None),
        ]
        assert client.get(f"{url}?limit=2").json()["has_more"] is True
        assert [r["id"] for r in client.get(f"{url}?limit=2&offset=2").json()["runs"]] == [
            "run_old"
        ]
        assert client.get(f"{url}/run_old").json()["messages"][0]["text"] == "Earlier decision"
        detail = client.get(f"{url}/run_new").json()
        assert detail["restored_from_run_id"] == "run_old"
        assert [message["text"] for message in detail["messages"]] == [
            "Earlier decision",
            "Later decision",
        ]
        assert client.get(f"{url}/run_check").json()["verdict"] == "FAIL"
        assert client.get(f"{url}/run_build").status_code == 404
        other = tmp_path / "other"
        git.git(tmp_path, "clone", str(git_repo), str(other))
        assert client.post("/repos", json={"path": str(other), "name": "other"}).status_code == 201
        assert client.get("/repos/other/foundation/runs").json()["runs"] == []
        assert client.get("/repos/other/foundation/runs/run_old").status_code == 404


def test_foundation_document_metadata_has_utf8_sizes_and_excludes_attachments(
    home: Home, git_repo: Path
) -> None:
    with TestClient(create_app(home)) as client:
        published_commit = _prepare_foundation_documents(client, home, git_repo)

        response = client.get("/repos/todo/foundation/documents")

    assert response.status_code == 200
    body = response.json()
    assert body == {
        "working": [{"path": "idea.md", "size": len("# Working café".encode())}],
        "published": [
            {
                "path": "constitution.md",
                "size": len(constitution.marker("published").encode()),
            },
            {"path": "goal/rules.md", "size": len("# Published café".encode())},
        ],
        "published_commit": published_commit,
    }
    assert all(
        "text" not in document for state in ("working", "published") for document in body[state]
    )


def test_foundation_document_content_reads_only_listed_documents(
    home: Home, git_repo: Path
) -> None:
    with TestClient(create_app(home)) as client:
        _prepare_foundation_documents(client, home, git_repo)

        working = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "working", "path": "idea.md"},
        )
        published = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "published", "path": "goal/rules.md"},
        )
        attachment = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "working", "path": "attachments/source.md"},
        )

    assert working.status_code == 200
    assert working.json() == {
        "path": "idea.md",
        "text": "# Working café",
        "size": len("# Working café".encode()),
    }
    assert published.status_code == 200
    assert published.json() == {
        "path": "goal/rules.md",
        "text": "# Published café",
        "size": len("# Published café".encode()),
    }
    assert attachment.status_code == 404


def test_foundation_document_content_rejects_unknown_paths(home: Home, git_repo: Path) -> None:
    with TestClient(create_app(home)) as client:
        _prepare_foundation_documents(client, home, git_repo)

        listed = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "working", "path": "idea.md"},
        )
        unknown = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "working", "path": "missing.md"},
        )
        traversal = client.get(
            "/repos/todo/foundation/documents/content",
            params={"state": "published", "path": "../../.compose/memory/goal/rules.md"},
        )

    assert listed.status_code == 200
    assert unknown.status_code == 404
    assert traversal.status_code == 404
