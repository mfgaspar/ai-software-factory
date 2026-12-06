"""Persistence helpers for restoring a brainstorming session's working design summary."""

from __future__ import annotations

import base64
import contextlib
import hashlib
import json
import os
import tempfile
from pathlib import Path
from typing import Literal, TypedDict

from compose.consolidation import design

DraftRestoreStatus = Literal["restored", "no_draft", "missing_snapshot", "base_mismatch"]

_SNAPSHOT = "working-summary.json"
_VERSION = 1
_KINDS = {Path(design.DESIGN_FILE).name, Path(design.NEXT_FILE).name}


class _Snapshot(TypedDict):
    version: int
    has_draft: bool
    working_file_kind: str | None
    approved_base_digest: str | None
    draft_base64: str | None


def _digest(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def _read_approved_base(workdir: Path) -> bytes | None:
    try:
        return (workdir / design.DESIGN_FILE).read_bytes()
    except FileNotFoundError:
        return None


def _write_snapshot(path: Path, data: bytes) -> None:
    """Create the snapshot atomically without replacing an earlier archive."""
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=".working-summary.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        with contextlib.suppress(FileExistsError):
            os.link(temporary, path)
    finally:
        Path(temporary).unlink(missing_ok=True)


def _write_draft(path: Path, content: bytes) -> None:
    """Replace a working draft atomically while leaving the approved file alone."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def archive_working_summary(run_dir: Path, workdir: Path) -> None:
    """Archive this run's unapproved working summary, once, beside the run."""
    run_dir.mkdir(parents=True, exist_ok=True)
    snapshot_path = run_dir / _SNAPSHOT
    if snapshot_path.exists():
        return

    working_path = design.working_path(workdir)
    content: bytes | None = None
    kind: str | None = None
    approved_base_digest: str | None = None
    if working_path.is_file() and not design.is_approved(working_path):
        content = working_path.read_bytes()
        kind = working_path.name
        if kind == Path(design.NEXT_FILE).name:
            approved_base = (workdir / design.DESIGN_FILE).read_bytes()
            approved_base_digest = _digest(approved_base)

    metadata: _Snapshot = {
        "version": _VERSION,
        "has_draft": content is not None,
        "working_file_kind": kind,
        "approved_base_digest": approved_base_digest,
        "draft_base64": base64.b64encode(content).decode("ascii") if content is not None else None,
    }
    _write_snapshot(
        snapshot_path,
        (json.dumps(metadata, sort_keys=True, separators=(",", ":")) + "\n").encode("utf-8"),
    )


def _load_snapshot(path: Path) -> _Snapshot:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if (
        not isinstance(raw, dict)
        or raw.get("version") != _VERSION
        or not isinstance(raw.get("has_draft"), bool)
    ):
        raise ValueError(f"invalid brainstorming working-summary snapshot: {path}")
    if raw["has_draft"]:
        if raw.get("working_file_kind") not in _KINDS or not isinstance(
            raw.get("draft_base64"), str
        ):
            raise ValueError(f"invalid brainstorming working-summary snapshot: {path}")
        try:
            base64.b64decode(raw["draft_base64"], validate=True)
        except ValueError as exc:
            raise ValueError(f"invalid brainstorming working-summary snapshot: {path}") from exc
    elif any(raw.get(key) is not None for key in ("working_file_kind", "draft_base64")):
        raise ValueError(f"invalid brainstorming working-summary snapshot: {path}")
    if raw.get("approved_base_digest") is not None and not isinstance(
        raw.get("approved_base_digest"), str
    ):
        raise ValueError(f"invalid brainstorming working-summary snapshot: {path}")
    return raw  # type: ignore[return-value]


def restore_working_summary(run_dir: Path, workdir: Path) -> DraftRestoreStatus:
    """Restore a saved draft unless its approved revision base has changed."""
    snapshot_path = run_dir / _SNAPSHOT
    if not snapshot_path.is_file():
        return "missing_snapshot"
    snapshot = _load_snapshot(snapshot_path)
    if not snapshot["has_draft"]:
        return "no_draft"

    kind = snapshot["working_file_kind"]
    assert kind is not None
    approved_path = workdir / design.DESIGN_FILE
    if kind == Path(design.NEXT_FILE).name:
        approved_base = _read_approved_base(workdir)
        if (
            approved_base is None
            or snapshot["approved_base_digest"] is None
            or _digest(approved_base) != snapshot["approved_base_digest"]
        ):
            return "base_mismatch"
    elif approved_path.exists() and design.is_approved(approved_path):
        return "base_mismatch"

    draft_base64 = snapshot["draft_base64"]
    assert draft_base64 is not None
    draft = base64.b64decode(draft_base64, validate=True)
    _write_draft(workdir / ".consolidation" / kind, draft)
    return "restored"
