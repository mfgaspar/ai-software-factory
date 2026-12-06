"""A project's documents, as the brainstorming agent sees them, and files people attach.

The documents are read where Brainstorming and Fidelity Consolidation work: the consolidation
worktree, or the default branch while there is none. They are the files at the top of the repo and
under ``docs/``, ``specs/``, ``.consolidation/`` and ``.compose/memory/`` with a document extension.
Attachments are saved in the consolidation worktree under ``.consolidation/attachments/``, where the
agent can read them; they are committed with the consolidation documents.
"""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, UploadFile

from compose.access import audit
from compose.access.principal import Action, require
from compose.api.deps import P, S
from compose.consolidation import branch, compat
from compose.consolidation import service as consolidation
from compose.core.models import Repo
from compose.repos import files as repo_files
from compose.repos import git, registry

router = APIRouter(prefix="/repos/{repo}/documents", tags=["documents"])

ATTACHMENTS_DIR = ".consolidation/attachments"
FOLDERS = ("docs/", "specs/", ".consolidation/", f"{compat.LEGACY_DIR}/", ".compose/memory/")
EXTENSIONS = (
    ".md", ".markdown", ".txt", ".rst", ".adoc", ".pdf", ".docx", ".csv", ".json", ".yaml",
    ".yml", ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp",
)  # fmt: skip
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_UPLOAD_FILES = 10


def _is_document(path: str) -> bool:
    if not path.lower().endswith(EXTENSIONS):
        return False
    return "/" not in path or path.startswith(FOLDERS)


def _group(path: str) -> str:
    if path.startswith(f"{ATTACHMENTS_DIR}/"):
        return "attachment"
    if path.startswith((".consolidation/", f"{compat.LEGACY_DIR}/", ".compose/memory/")):
        return "foundation"
    return "project"


def _checkout(server: S, repo: Repo) -> Path | None:
    """The consolidation worktree when it is checked out, else None (read the default branch)."""
    expected = branch.worktree_path(server.home, repo).resolve()
    name = compat.branch_ref(Path(repo.path), server.config.consolidation.branch)
    for wt in git.worktree_list(Path(repo.path)):
        if wt.branch == name and wt.path == expected and expected.is_dir():
            return expected
    return None


def _listed(server: S, repo: Repo) -> tuple[str, list[dict[str, Any]]]:
    checkout = _checkout(server, repo)
    root = Path(repo.path)
    out: list[dict[str, Any]] = []
    if checkout is not None:
        raw = git.run_git(
            checkout, "ls-files", "-z", "--cached", "--others", "--exclude-standard"
        ).stdout
        for path in sorted(set(filter(None, raw.split("\0")))):
            target = checkout / path
            if not _is_document(path) or target.is_symlink() or not target.is_file():
                continue
            stat = target.stat()
            modified = datetime.fromtimestamp(stat.st_mtime, UTC).isoformat()
            out.append(
                {"path": path, "group": _group(path), "size": stat.st_size, "modified": modified}
            )
        return "worktree", out
    base = branch.default_branch(repo)
    proc = git.run_git(root, "ls-tree", "-r", "-z", "--long", base, check=False)
    for entry in filter(None, proc.stdout.split("\0") if proc.returncode == 0 else []):
        meta, path = entry.split("\t", 1)
        mode, kind, _, size = meta.split()
        if kind != "blob" or mode not in {"100644", "100755"} or not _is_document(path):
            continue
        out.append({"path": path, "group": _group(path), "size": int(size), "modified": None})
    return "default_branch", out


def _version(listed: list[dict[str, Any]]) -> str:
    key = "\n".join(f"{d['path']}\t{d['size']}\t{d['modified']}" for d in listed)
    return hashlib.sha256(key.encode()).hexdigest()[:16]


@router.get("")
def list_documents(repo: str, server: S, p: P) -> dict[str, Any]:
    """``{source, version, documents}``: the documents, ``{path, group, size, modified}``,
    sorted by path. ``group`` is ``project``, ``foundation`` or ``attachment``; ``source``
    says where they were read (``worktree`` or ``default_branch``); ``version`` changes when
    any document is added, removed or changed, so a client can poll it cheaply."""
    found = registry.get_repo(server.db, repo)
    require(server.db, p, Action.VIEW, found)
    source, listed = _listed(server, found)
    return {"source": source, "version": _version(listed), "documents": listed}


@router.get("/content")
def document_content(
    repo: str, server: S, p: P, path: Annotated[str, Query(min_length=1)]
) -> dict[str, Any]:
    """A document's content (UTF-8 text, cut at 512 KB; ``binary: true`` and no text for a
    binary file such as a PDF). 404 for a path that isn't one of the documents."""
    found = registry.get_repo(server.db, repo)
    require(server.db, p, Action.VIEW, found)
    try:
        rel = repo_files.clean_path(path)
    except repo_files.FileError as exc:
        raise HTTPException(422, str(exc)) from None
    if not _is_document(rel):
        raise HTTPException(404, f"{rel!r} isn't one of {found.name}'s documents")
    checkout = _checkout(server, found)
    try:
        content = (
            repo_files.read_checkout(checkout, rel)
            if checkout is not None
            else repo_files.read_commit(
                Path(found.path), branch.default_branch(found), rel, source="default_branch"
            )
        )
    except repo_files.FileError as exc:
        raise HTTPException(422, str(exc)) from None
    if content is None:
        raise HTTPException(404, f"No document {rel!r} in {found.name}")
    return content.json()


_UNSAFE = re.compile(r"[^A-Za-z0-9._-]+")


def _safe_name(name: str) -> str:
    stem = PurePosixPath(name.replace("\\", "/")).name
    cleaned = _UNSAFE.sub("-", stem).strip(".-")[:120]
    if not cleaned:
        raise HTTPException(422, f"{name!r} isn't a file name")
    return cleaned


def _free(folder: Path, name: str) -> Path:
    target = folder / name
    stem, dot, ext = name.rpartition(".")
    if not dot:
        stem, ext = name, ""
    n = 2
    while target.exists():
        target = folder / (f"{stem}-{n}.{ext}" if dot else f"{stem}-{n}")
        n += 1
    return target


@router.post("", status_code=201)
async def upload_documents(repo: str, files: list[UploadFile], server: S, p: P) -> dict[str, Any]:
    """Attach files (multipart, field ``files``, up to 10 of 10 MB each): saved in the consolidation
    worktree under ``.consolidation/attachments/`` (made from the default branch when there is
    none), a taken name getting ``-2``, ``-3``…. Answers ``{documents: [{path, size}]}``, the paths
    to point the brainstorming at. Member; audited as ``document_upload``."""
    found = registry.get_repo(server.db, repo)
    require(server.db, p, Action.WORK, found)
    if not files:
        raise HTTPException(422, "Attach at least one file")
    if len(files) > MAX_UPLOAD_FILES:
        raise HTTPException(422, f"Attach at most {MAX_UPLOAD_FILES} files at once")
    names = [_safe_name(f.filename or "") for f in files]
    if not all(_is_document(f"{ATTACHMENTS_DIR}/{n}") for n in names):
        bad = [n for n in names if not _is_document(f"{ATTACHMENTS_DIR}/{n}")]
        allowed = ", ".join(EXTENSIONS)
        raise HTTPException(422, f"Can't attach {', '.join(bad)}: use one of {allowed}")
    blobs: list[bytes] = []
    for f, name in zip(files, names, strict=True):
        data = await f.read(MAX_UPLOAD_BYTES + 1)
        if len(data) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, f"{name} is larger than 10 MB")
        blobs.append(data)
    workdir = consolidation.workdir(
        server.home, found, server.config.consolidation.branch, create=True
    )
    assert workdir is not None  # create=True makes it
    folder = workdir / ATTACHMENTS_DIR
    folder.mkdir(parents=True, exist_ok=True)
    saved = []
    for name, data in zip(names, blobs, strict=True):
        target = _free(folder, name)
        target.write_bytes(data)
        saved.append({"path": target.relative_to(workdir).as_posix(), "size": len(data)})
    audit.record(
        server.db, actor_id=p.id, actor_name=p.name, action="document_upload",
        repo_id=found.id, detail={"paths": [s["path"] for s in saved]},
    )  # fmt: skip
    return {"documents": saved}
