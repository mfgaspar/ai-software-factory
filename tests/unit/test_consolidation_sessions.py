from __future__ import annotations

import base64
import hashlib
import json
from pathlib import Path

import pytest

from compose.consolidation import design
from compose.consolidation.sessions import archive_working_summary, restore_working_summary


@pytest.mark.parametrize(
    ("kind", "workdir", "draft"),
    [
        ("design-summary.md", "first", b"---\nstatus: draft\n---\nFirst draft\n"),
        (
            "design-summary.next.md",
            "revision",
            b"---\nstatus: draft\n---\nRevision draft\r\n",
        ),
    ],
)
def test_archive_and_restore_working_summary(
    tmp_path: Path, kind: str, workdir: str, draft: bytes
) -> None:
    source = tmp_path / "source"
    run_dir = tmp_path / "runs" / "run-1"
    source.mkdir()
    if workdir == "revision":
        (source / design.DESIGN_FILE).parent.mkdir(parents=True)
        (source / design.DESIGN_FILE).write_bytes(
            b"---\nstatus: approved\nrevision: 2\napproved_by: user\napproved_at: now\n---\nBase\n"
        )
    working_file = source / f".consolidation/{kind}"
    working_file.parent.mkdir(parents=True, exist_ok=True)
    working_file.write_bytes(draft)

    archive_working_summary(run_dir, source)

    snapshot = json.loads((run_dir / "working-summary.json").read_text())
    assert snapshot["working_file_kind"] == kind
    assert base64.b64decode(snapshot["draft_base64"]) == draft
    target = tmp_path / "restored"
    if workdir == "revision":
        (target / design.DESIGN_FILE).parent.mkdir(parents=True)
        (target / design.DESIGN_FILE).write_bytes((source / design.DESIGN_FILE).read_bytes())

    assert restore_working_summary(run_dir, target) == "restored"
    assert (target / f".consolidation/{kind}").read_bytes() == draft


def test_revision_snapshot_records_approved_base_digest(tmp_path: Path) -> None:
    workdir = tmp_path / "work"
    approved = workdir / design.DESIGN_FILE
    approved.parent.mkdir(parents=True)
    approved.write_bytes(
        b"---\nstatus: approved\nrevision: 2\napproved_by: user\napproved_at: now\n---\nBase\n"
    )
    (workdir / design.NEXT_FILE).write_text("---\nstatus: draft\n---\nRevision\n")
    run_dir = tmp_path / "run"

    archive_working_summary(run_dir, workdir)

    snapshot = json.loads((run_dir / "working-summary.json").read_text())
    assert snapshot["approved_base_digest"] == hashlib.sha256(approved.read_bytes()).hexdigest()


def test_archive_and_restore_no_draft(tmp_path: Path) -> None:
    run_dir = tmp_path / "run"
    workdir = tmp_path / "work"

    archive_working_summary(run_dir, workdir)

    snapshot = json.loads((run_dir / "working-summary.json").read_text())
    assert snapshot["has_draft"] is False
    assert restore_working_summary(run_dir, workdir) == "no_draft"


def test_missing_snapshot_is_reported_for_legacy_run(tmp_path: Path) -> None:
    assert restore_working_summary(tmp_path / "legacy-run", tmp_path / "work") == "missing_snapshot"


def test_changed_approved_base_keeps_approved_file_and_stale_draft_untouched(
    tmp_path: Path,
) -> None:
    source = tmp_path / "source"
    approved = source / design.DESIGN_FILE
    approved.parent.mkdir(parents=True)
    approved.write_bytes(
        b"---\nstatus: approved\nrevision: 1\napproved_by: user\napproved_at: now\n---\nOld base\n"
    )
    (source / design.NEXT_FILE).write_text("---\nstatus: draft\n---\nOld revision\n")
    run_dir = tmp_path / "run"
    archive_working_summary(run_dir, source)

    target = tmp_path / "target"
    target_approved = target / design.DESIGN_FILE
    target_approved.parent.mkdir(parents=True)
    target_approved.write_bytes(approved.read_bytes().replace(b"Old base", b"New base"))
    stale_draft = target / design.NEXT_FILE
    stale_draft.write_bytes(b"existing draft must not change")
    before_approved = target_approved.read_bytes()
    before_draft = stale_draft.read_bytes()

    assert restore_working_summary(run_dir, target) == "base_mismatch"
    assert target_approved.read_bytes() == before_approved
    assert stale_draft.read_bytes() == before_draft


def test_first_draft_does_not_replace_a_later_approved_summary(tmp_path: Path) -> None:
    source = tmp_path / "source"
    first_draft = source / design.DESIGN_FILE
    first_draft.parent.mkdir(parents=True)
    first_draft.write_bytes(b"---\nstatus: draft\n---\nFirst draft\n")
    run_dir = tmp_path / "run"
    archive_working_summary(run_dir, source)

    target = tmp_path / "target"
    approved = target / design.DESIGN_FILE
    approved.parent.mkdir(parents=True)
    approved.write_bytes(
        b"---\nstatus: approved\nrevision: 1\napproved_by: user\napproved_at: now\n---\nApproved\n"
    )
    before = approved.read_bytes()

    assert restore_working_summary(run_dir, target) == "base_mismatch"
    assert approved.read_bytes() == before


def test_rearchiving_run_is_idempotent(tmp_path: Path) -> None:
    workdir = tmp_path / "work"
    draft = workdir / design.DESIGN_FILE
    draft.parent.mkdir(parents=True)
    draft.write_bytes(b"first contents")
    run_dir = tmp_path / "run"

    archive_working_summary(run_dir, workdir)
    first_snapshot = (run_dir / "working-summary.json").read_bytes()
    draft.write_bytes(b"later contents")
    archive_working_summary(run_dir, workdir)

    assert (run_dir / "working-summary.json").read_bytes() == first_snapshot
