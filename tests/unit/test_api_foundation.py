"""Project foundation reads share the existing Git and run stores."""

from contextlib import closing
from datetime import UTC, datetime
from pathlib import Path

from fastapi.testclient import TestClient

from compose.api.app import create_app
from compose.clarity import branch, constitution
from compose.core import store
from compose.core.db import open_database
from compose.core.home import Home
from compose.core.models import Run, RunStatus
from compose.repos import git, registry
from compose.runner.state import RunFiles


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
        clarity = worktree / ".clarity"
        clarity.mkdir()
        (clarity / "design-summary.md").write_text("# Proposed design")
        (clarity / "verdict.yml").write_text("result: PASS\n")
        (clarity / "linked.md").symlink_to(git_repo / ".compose/memory/goal/rules.md")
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
                (1, "run_old", "brainstorm"),
                (2, "run_new", "brainstorm"),
                (3, "run_check", "clarity-validate"),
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
            ("run_check", {"type": "clarity_verdict", "result": "FAIL"}),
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
