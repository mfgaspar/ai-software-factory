"""Read a project's current foundation and its repo-scoped runs."""

from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query

from compose.access.principal import Action, require
from compose.api.deps import P, S
from compose.consolidation import branch, compat, constitution, memory
from compose.consolidation.service import BRAINSTORMING
from compose.core import store
from compose.core.models import Repo, Run
from compose.repos import git, registry
from compose.runner.state import RunFiles
from compose.tracking import views

router = APIRouter(prefix="/repos/{repo}/foundation", tags=["foundation"])
WORKFLOWS = (BRAINSTORMING, "consolidation", "consolidation-validate")
HISTORY_FILTER = (
    "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL AND workflow_id IN (?, ?, ?)"
)
CONSOLIDATION_DIR = ".consolidation"


def _project(server: S, p: P, name: str) -> Repo:
    found = registry.get_repo(server.db, name)
    require(server.db, p, Action.VIEW, found)
    return found


def _ref(root: Path, name: str) -> str | None:
    result = git.run_git(
        root, "rev-parse", "--verify", f"refs/heads/{name}^{{commit}}", check=False
    )
    return result.stdout.strip() if result.returncode == 0 else None


def _committed_docs(
    root: Path, commit: str | None, directory: str, extensions: tuple[str, ...]
) -> list[dict[str, str]]:
    if commit is None:
        return []
    entries = git.run_git(root, "ls-tree", "-r", "-z", commit, "--", directory).stdout
    result: list[dict[str, str]] = []
    for entry in entries.split("\0"):
        if not entry:
            continue
        meta, name = entry.split("\t", 1)
        mode, _, object_id = meta.split()
        if mode not in {"100644", "100755"} or not name.endswith(extensions):
            continue
        text = git.run_git(root, "cat-file", "blob", object_id).stdout
        result.append({"path": name.removeprefix(f"{directory}/"), "text": text})
    return result


def _working_docs(
    server: S, repo: Repo, root: Path, base_commit: str | None
) -> list[dict[str, str]]:
    consolidation_branch = compat.branch_ref(root, server.config.consolidation.branch)
    expected = branch.worktree_path(server.home, repo).resolve()
    cached = next(
        (
            wt.path
            for wt in git.worktree_list(root)
            if wt.branch == consolidation_branch and wt.path == expected
        ),
        None,
    )
    if cached is not None and cached.is_dir():
        directory = cached / compat.docs_dir(cached)
        if directory.is_symlink():
            return []
        return [
            {
                "path": path.relative_to(directory).as_posix(),
                "text": path.read_text(encoding="utf-8"),
            }
            for path in sorted(directory.rglob("*.md"))
            if not path.is_symlink() and path.is_file()
        ]
    commit = _ref(root, compat.branch_ref(root, consolidation_branch)) or base_commit
    folder = compat.docs_dir_on_ref(root, commit) if commit else CONSOLIDATION_DIR
    return _committed_docs(root, commit, folder, (".md",))


@router.get("")
def documents(repo: str, server: S, p: P) -> dict[str, Any]:
    found = _project(server, p, repo)
    root = Path(found.path)
    base = _ref(root, branch.default_branch(found))
    # The committed default branch is what future feature worktrees inherit, not a dirty
    # checkout or the Fidelity Consolidation worktree, which can have a newer PASS pending merge.
    published = base if base and constitution.read_ref(root, base) else None
    return {
        "working": _working_docs(server, found, root, base),
        "published_commit": published,
        "published": _committed_docs(
            root, published, memory.MEMORY_DIR, (".md", ".yaml", ".yml", ".json")
        ),
    }


@router.get("/documents")
def document_metadata(repo: str, server: S, p: P) -> dict[str, Any]:
    found = _project(server, p, repo)
    root = Path(found.path)
    base = _ref(root, branch.default_branch(found))
    published = base if base and constitution.read_ref(root, base) else None
    working_docs = [
        document
        for document in _working_docs(server, found, root, base)
        if not document["path"].startswith("attachments/")
    ]
    published_docs = _committed_docs(
        root, published, memory.MEMORY_DIR, (".md", ".yaml", ".yml", ".json")
    )
    return {
        "working": [
            {"path": document["path"], "size": len(document["text"].encode("utf-8"))}
            for document in working_docs
        ],
        "published": [
            {"path": document["path"], "size": len(document["text"].encode("utf-8"))}
            for document in published_docs
        ],
        "published_commit": published,
    }


@router.get("/documents/content")
def document_content(
    repo: str,
    server: S,
    p: P,
    state: Literal["working", "published"],
    path: str,
) -> dict[str, Any]:
    found = _project(server, p, repo)
    root = Path(found.path)
    base = _ref(root, branch.default_branch(found))
    published = base if base and constitution.read_ref(root, base) else None

    documents = (
        _working_docs(server, found, root, base)
        if state == "working"
        else _committed_docs(root, published, memory.MEMORY_DIR, (".md", ".yaml", ".yml", ".json"))
    )
    document = next(
        (
            item
            for item in documents
            if item["path"] == path
            and (state != "working" or not item["path"].startswith("attachments/"))
        ),
        None,
    )
    if document is None:
        raise HTTPException(404, "No such foundation document in this state")
    return {
        "path": document["path"],
        "text": document["text"],
        "size": len(document["text"].encode("utf-8")),
    }


@router.get("/runs")
def history(
    repo: str,
    server: S,
    p: P,
    limit: Annotated[int, Query(ge=1, le=100)] = 25,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict[str, Any]:
    found = _project(server, p, repo)
    rows = server.db.execute(
        f"SELECT * FROM runs WHERE {HISTORY_FILTER} "
        "ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        (found.id, *WORKFLOWS, limit + 1, offset),
    )
    runs = [Run.from_row(row) for row in rows]
    return {
        "runs": [_run_brief(server, run) for run in runs[:limit]],
        "has_more": len(runs) > limit,
    }


def _run_brief(server: S, run: Run) -> dict[str, Any]:
    verdict = None
    if run.workflow_id != BRAINSTORMING:
        files = RunFiles(server.home.run_dir(run.id))
        verdict = next(
            (
                event["result"]
                for event in reversed(files.read_events())
                if event.get("type") == "consolidation_verdict"
                and event.get("result") in ("PASS", "FAIL")
            ),
            None,
        )
    return {**views.run_brief(server.db, run), "verdict": verdict}


@router.get("/runs/{run_id}")
def run_history(repo: str, run_id: str, server: S, p: P) -> dict[str, Any]:
    found = _project(server, p, repo)
    run = store.get(server.db, Run, run_id)
    if (
        run is None
        or run.repo_id != found.id
        or run.feature_id is not None
        or run.parent_run_id is not None
        or run.workflow_id not in WORKFLOWS
    ):
        raise HTTPException(404, "No such foundation run in this project")
    brainstorming = run.workflow_id == BRAINSTORMING
    return {
        **_run_brief(server, run),
        "messages": views.conversation_lineage(server.db, server.home, run)
        if brainstorming
        else [],
        "steps": []
        if brainstorming
        else [views.step_summary(step) for step in views.step_execs(server.db, run.id)],
    }
