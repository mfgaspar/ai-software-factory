from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest

from compose.consolidation import design, fingerprint
from compose.runner.errors import InputError

SAMPLE = (
    "---\nstatus: draft\nrevision: 1\napproved_by: null\napproved_at: null\n---\n"
    "# X\n## Goals\n- **G-1** Fast\n- **G-2** Cheap (withdrawn: out of scope)\n"
    "## Constraints\n- **C-1** Python\n"
)
APPROVED = SAMPLE.replace("status: draft", "status: approved")
# approved and recorded by compose: approved_by and approved_at are set
RECORDED = APPROVED.replace("approved_by: null", "approved_by: Ana").replace(
    "approved_at: null", "approved_at: '2026-11-25T00:00:00+00:00'"
)


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def test_parse_reads_items_and_withdrawn() -> None:
    summary, found = design.parse(SAMPLE)
    assert found == []
    assert summary is not None
    assert summary.ids == ["G-1", "G-2", "C-1"]
    assert [i.withdrawn for i in summary.items] == [False, True, False]


def test_duplicate_and_unknown_prefix_are_problems() -> None:
    found = design.problems(SAMPLE + "- **G-1** Again\n- **X-1** What\n", None)
    assert any("G-1" in p and "duplicate" in p for p in found)
    assert any("X-1" in p for p in found)


def test_deleted_id_from_previous_revision_is_a_problem() -> None:
    previous, _ = design.parse(SAMPLE)
    found = design.problems(SAMPLE.replace("- **C-1** Python\n", ""), previous)
    assert found == ["C-1 was in revision 1 and is gone; mark it (withdrawn: <reason>) instead"]


def test_withdrawn_previous_id_is_fine() -> None:
    previous, _ = design.parse(SAMPLE)
    text = SAMPLE.replace("- **C-1** Python", "- **C-1** Python (withdrawn: no)")
    assert design.problems(text, previous) == []


def test_front_matter_problems() -> None:
    assert design.parse("# no front matter\n")[0] is None
    bad = "---\nstatus: wip\nrevision: 0\n---\n- **G-1** a\n"
    found = design.problems(bad, None)
    assert any("status" in p for p in found)
    assert any("revision" in p for p in found)
    assert any("approved_by" in p for p in found)


def test_prepare_first_brainstorming_uses_design_file(tmp_path: Path) -> None:
    assert design.prepare(tmp_path) == tmp_path / design.DESIGN_FILE
    write(tmp_path / design.DESIGN_FILE, APPROVED.replace("approved", "draft", 1))
    assert design.working_path(tmp_path) == tmp_path / design.DESIGN_FILE


def test_revision_works_in_next_and_approve_promotes(tmp_path: Path) -> None:
    write(tmp_path / design.DESIGN_FILE, RECORDED)
    working = design.prepare(tmp_path)
    assert working == tmp_path / design.NEXT_FILE
    loaded = design.load(working)
    assert loaded is not None and loaded.status == "draft"
    kept = design.load(tmp_path / design.DESIGN_FILE)
    assert kept is not None and kept.status == "approved"
    working.write_text(working.read_text().replace("status: draft", "status: approved"))
    assert design.is_approved(working)
    assert design.brief(tmp_path)["revising"] is True
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert (done.revision, done.approved_by) == (2, "Rui")
    assert done.approved_at == "2026-11-26T00:00:00+00:00"
    assert not (tmp_path / design.NEXT_FILE).exists()
    assert design.load(tmp_path / design.DESIGN_FILE) == done
    body = (tmp_path / design.DESIGN_FILE).read_text().split("---\n", 2)[2]
    assert body == SAMPLE.split("---\n", 2)[2]


def test_first_approval_is_revision_one_and_body_untouched(tmp_path: Path) -> None:
    write(tmp_path / design.DESIGN_FILE, SAMPLE)
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert (done.status, done.revision) == ("approved", 1)
    body = (tmp_path / design.DESIGN_FILE).read_text().split("---\n", 2)[2]
    assert body == SAMPLE.split("---\n", 2)[2]


def test_approve_without_file_raises(tmp_path: Path) -> None:
    with pytest.raises(InputError):
        design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))


def test_set_draft(tmp_path: Path) -> None:
    write(tmp_path / design.DESIGN_FILE, APPROVED)
    design.set_draft(tmp_path / design.DESIGN_FILE)
    assert not design.is_approved(tmp_path / design.DESIGN_FILE)


def test_reset_working_summary_deletes_first_draft(tmp_path: Path) -> None:
    working = tmp_path / design.DESIGN_FILE
    write(working, SAMPLE)

    assert design.reset_working_summary(tmp_path) is True
    assert not working.exists()


def test_reset_working_summary_deletes_unapproved_revision(tmp_path: Path) -> None:
    recorded = tmp_path / design.DESIGN_FILE
    write(recorded, RECORDED)
    recorded_before = recorded.read_bytes()
    working = tmp_path / design.NEXT_FILE
    write(working, SAMPLE.replace("revision: 1", "revision: 2"))

    assert design.reset_working_summary(tmp_path) is True
    assert not working.exists()
    assert recorded.read_bytes() == recorded_before


def test_reset_working_summary_preserves_approved_first_summary(tmp_path: Path) -> None:
    working = tmp_path / design.DESIGN_FILE
    write(working, APPROVED)
    approved_before = working.read_bytes()

    assert design.reset_working_summary(tmp_path) is False
    assert working.exists()
    assert working.read_bytes() == approved_before


def test_reset_working_summary_preserves_approved_revision(tmp_path: Path) -> None:
    recorded = tmp_path / design.DESIGN_FILE
    write(recorded, RECORDED)
    recorded_before = recorded.read_bytes()
    working = tmp_path / design.NEXT_FILE
    write(working, APPROVED.replace("revision: 1", "revision: 2"))

    assert design.reset_working_summary(tmp_path) is False
    assert working.exists()
    assert recorded.read_bytes() == recorded_before


def test_brief(tmp_path: Path) -> None:
    assert design.brief(tmp_path)["exists"] is False
    write(tmp_path / design.DESIGN_FILE, RECORDED)
    info = design.brief(tmp_path)
    assert info["exists"] is True and info["status"] == "approved" and info["revision"] == 1
    assert info["recorded"] is True
    assert info["items"] == {"G": 1, "N": 0, "A": 0, "C": 1, "D": 0, "O": 0}
    assert info["revising"] is False
    write(tmp_path / design.DESIGN_FILE, APPROVED)  # the skill said approved; compose didn't
    info = design.brief(tmp_path)
    assert (info["status"], info["recorded"]) == ("approved", False)


def test_an_approval_compose_never_recorded_is_a_first_brainstorming(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    write(path, APPROVED)  # status approved, approved_by and approved_at null
    assert design.is_approved(path) and not design.is_recorded(path)
    assert design.working_path(tmp_path) == path
    assert design.prepare(tmp_path) == path
    assert not (tmp_path / design.NEXT_FILE).exists()
    path.write_text(APPROVED)
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert (done.revision, done.approved_by) == (1, "Rui")
    assert design.is_recorded(path)


def test_recorded_revision_n_with_next_file_approves_as_n_plus_one(tmp_path: Path) -> None:
    write(tmp_path / design.DESIGN_FILE, RECORDED.replace("revision: 1", "revision: 4"))
    working = design.prepare(tmp_path)
    assert working == tmp_path / design.NEXT_FILE
    working.write_text(working.read_text().replace("status: draft", "status: approved"))
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert (done.revision, done.approved_by) == (5, "Rui")
    assert not working.exists()


def test_next_file_is_not_fingerprinted(git_repo: Path) -> None:
    before = fingerprint.of_dir(git_repo)
    write(git_repo / design.NEXT_FILE, SAMPLE)
    assert fingerprint.of_dir(git_repo) == before


CRLF = SAMPLE.replace("\n", "\r\n").replace("Fast", "Rápido ✓")


def _body(data: bytes) -> bytes:
    return data.split(b"---\r\n", 2)[2]


def test_approve_keeps_crlf_and_non_ascii_body_bytes(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    path.parent.mkdir(parents=True)
    path.write_bytes(CRLF.encode())
    done = design.approve(tmp_path, "Rui", datetime(2026, 11, 26, tzinfo=UTC))
    assert done.status == "approved" and done.items[0].text == "Rápido ✓"
    assert _body(path.read_bytes()) == _body(CRLF.encode())


def test_set_draft_keeps_crlf_and_non_ascii_body_bytes(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    path.parent.mkdir(parents=True)
    path.write_bytes(CRLF.replace("status: draft", "status: approved").encode())
    design.set_draft(path)
    assert not design.is_approved(path)
    assert _body(path.read_bytes()) == _body(CRLF.encode())


def test_malformed_ids_are_problems() -> None:
    text = SAMPLE + "- **G1** a\n- **g-1** b\n- **G-** c\n"
    found = design.problems(text, None)
    for bad in ("G1", "g-1", "G-"):
        assert any(p.startswith(f"{bad} ") for p in found), bad
    assert len(found) == 3


def test_malformed_id_attempts_include_two_letter_prefix() -> None:
    found = design.problems(SAMPLE + "- **GG-2** a\n", None)
    assert len(found) == 1 and found[0].startswith("GG-2 ")


def test_ordinary_bold_bullets_are_not_problems() -> None:
    text = (
        SAMPLE + "- **A. Terminal only** cheapest\n- **Note** x\n- **Note:** y\n- **Postgres** z\n"
    )
    assert design.problems(text, None) == []


@pytest.mark.parametrize(
    ("line", "token"),
    [
        ("- **G-1:** Fast", "G-1:"),
        ("- **G-3.** Fast", "G-3."),
        ("* **G-4** Fast", "G-4"),
        ("+ **G-5** Fast", "G-5"),
        ("1. **G-6** Fast", "G-6"),
        ("2) **G-7** Fast", "G-7"),
        ("* **G-8:** Fast", "G-8:"),
    ],
)
def test_near_miss_item_shapes_are_problems(line: str, token: str) -> None:
    summary, found = design.parse(SAMPLE + line + "\n")
    assert len(found) == 1 and found[0].startswith(f"{token} "), found
    assert summary is not None and summary.ids == ["G-1", "G-2", "C-1"]


def test_withdrawn_is_matched_in_any_case() -> None:
    summary, found = design.parse(SAMPLE + "- **C-2** Old (Withdrawn: replaced by C-3)\n")
    assert found == [] and summary is not None
    assert summary.items[-1].withdrawn


def test_ordinary_bold_bullets_with_other_markers_are_not_problems() -> None:
    text = SAMPLE + "* **A. Terminal only** x\n1. **Note:** y\n+ **Postgres** z\n- **A.** w\n"
    assert design.problems(text, None) == []


FORGED = APPROVED.replace("approved_by: null", "approved_by: Mallory").replace(
    "approved_at: null", "approved_at: '2026-01-01T00:00:00+00:00'"
)


def test_prepare_clears_a_stale_approval_on_an_unrecorded_summary(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    write(path, FORGED.replace("status: approved", "status: draft"))
    assert design.prepare(tmp_path) == path
    summary = design.load(path)
    assert summary is not None
    assert (summary.status, summary.approved_by, summary.approved_at) == ("draft", None, None)
    path.write_text(path.read_text().replace("status: draft", "status: approved"))
    assert not design.is_recorded(path)  # the skill's approval alone is never recorded


def test_guard_restores_compose_fields_and_keeps_the_body(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    write(path, CRLF)
    kept = design.guard(tmp_path, path)
    forged = (
        CRLF.replace("approved_by: null", "approved_by: Mallory")
        .replace("revision: 1", "revision: 7")
        .replace("status: draft", "status: approved")
    )
    path.write_bytes(forged.encode())
    keys, recorded = design.restore(tmp_path, kept)
    assert (keys, recorded) == (["revision", "approved_by"], False)
    summary = design.load(path)
    assert summary is not None
    assert (summary.status, summary.revision, summary.approved_by) == ("approved", 1, None)
    assert _body(path.read_bytes()) == _body(CRLF.encode())
    assert design.restore(tmp_path, design.guard(tmp_path, path)) == ([], False)


def test_guard_of_a_new_summary_expects_compose_defaults(tmp_path: Path) -> None:
    path = tmp_path / design.DESIGN_FILE
    kept = design.guard(tmp_path, path)
    write(path, FORGED)
    assert design.restore(tmp_path, kept) == (["approved_by", "approved_at"], False)
    assert not design.is_recorded(path)


def test_guard_restores_the_recorded_file_during_a_revision(tmp_path: Path) -> None:
    recorded = tmp_path / design.DESIGN_FILE
    write(recorded, RECORDED.replace("revision: 1", "revision: 3"))
    before = recorded.read_bytes()
    working = design.prepare(tmp_path)
    kept = design.guard(tmp_path, working)
    write(recorded, SAMPLE)
    working.write_text(working.read_text().replace("revision: 3", "revision: 4"))
    assert design.restore(tmp_path, kept) == (["revision"], True)
    assert recorded.read_bytes() == before
    assert design.load(working).revision == 3  # type: ignore[union-attr]
    recorded.unlink()
    assert design.restore(tmp_path, kept) == ([], True)
    assert recorded.read_bytes() == before
