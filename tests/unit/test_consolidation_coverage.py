"""The coverage record's checks: one test per rule, each breaking exactly one thing."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
import yaml

from compose.consolidation import coverage, fingerprint
from compose.repos import git

STACK = "goal/requirements.md#stack"  # a person area
PERFORMANCE = "goal/requirements.md#performance"  # a default area
UNKNOWNS = "goal/open-questions.md#blocking-unknowns"  # a multiple area


def write_record(
    consolidation: Path, entries: list[dict[str, Any]], documents: dict[str, str]
) -> None:
    text = yaml.safe_dump({"areas": entries, "documents": documents}, sort_keys=False)
    (consolidation / coverage.COVERAGE_FILE).write_text(text)


def write_questions(consolidation: Path, items: list[dict[str, Any]]) -> None:
    (consolidation / "questions.yml").write_text(
        yaml.safe_dump({"questions": items}, sort_keys=False)
    )


def read_record(consolidation: Path) -> tuple[list[dict[str, Any]], dict[str, str]]:
    data = yaml.safe_load((consolidation / coverage.COVERAGE_FILE).read_text())
    return data["areas"], data["documents"]


def scaffold(tmp_path: Path, config: dict[str, Any] | None = None) -> Path:
    """A ``.consolidation/`` with every effective document on disk and a clean record."""
    consolidation = tmp_path / ".consolidation"
    consolidation.mkdir()
    if config is not None:
        (consolidation / "config.yml").write_text(yaml.safe_dump(config))
    found = coverage.effective(consolidation)
    for path in found.documents:
        (consolidation / path).parent.mkdir(parents=True, exist_ok=True)
        (consolidation / path).write_text("---\nstatus: draft\n---\n# Doc\n")
    entries = [
        {"area": a.id, "status": "settled", "basis": "README.md", "questions": [], "round": 1}
        for a in found.areas
    ]
    write_record(consolidation, entries, dict.fromkeys(found.documents, "abc123"))
    write_questions(consolidation, [])
    return consolidation


def change(consolidation: Path, area: str, **fields: Any) -> None:
    entries, documents = read_record(consolidation)
    for entry in entries:
        if entry["area"] == area:
            entry.update(fields)
    write_record(consolidation, entries, documents)


def gap(qid: str, area: str | None, **fields: Any) -> dict[str, Any]:
    return {"id": qid, "kind": "gap", "question": "What?", "area": area, **fields}


@pytest.fixture
def consolidation(tmp_path: Path) -> Path:
    return scaffold(tmp_path)


def ask(consolidation: Path, area: str, *items: dict[str, Any]) -> None:
    """Mark ``area`` as needing a person and raise ``items`` for it."""
    change(consolidation, area, status="needs-person", basis="", questions=[q["id"] for q in items])
    write_questions(consolidation, list(items))


# ---------------------------------------------------------------------- the areas


def test_shipped_areas_follow_the_manifest(consolidation: Path) -> None:
    found = coverage.effective(consolidation)
    ids = [a.id for a in found.areas]
    assert len(ids) == len(set(ids))
    assert ids[0] == "goal/problem.md#problem"
    assert "failures/fmea.md" not in found.documents  # optional unless the config adds it
    by_id = {a.id: a for a in found.areas}
    assert by_id[STACK].ask == "person"
    assert by_id[PERFORMANCE].ask == "default"
    assert by_id[UNKNOWNS].multiple and by_id[UNKNOWNS].ask == "person"
    assert found.cap == 10
    assert found.problems == []


def test_config_changes_the_effective_areas(tmp_path: Path) -> None:
    config = {
        "mandatory": {
            "remove": ["product/ux-standards.md"],
            "add": ["failures/fmea.md", "ops/runbook.md", "ops/oncall.md"],
        },
        "not_applicable": {"data/data-model.md": "Stateless"},
        "documents": {
            "ops/runbook.md": {
                "required_sections": ["Alerts", "Rollback plan"],
                "walk_after": "ops/setup-guide.md",
            },
            "ops/oncall.md": {
                "required_sections": ["Rota"],
                "areas": [{"id": "rota", "ask": "person", "what": "Who is on call."}],
            },
        },
        "areas": {
            PERFORMANCE: {"ask": "person"},
            "data/data-model.md#retention": {"ask": "default"},
        },
    }
    consolidation = tmp_path / ".consolidation"
    consolidation.mkdir()
    (consolidation / "config.yml").write_text(yaml.safe_dump(config))
    found = coverage.effective(consolidation)
    by_id = {a.id: a for a in found.areas}
    assert found.problems == []
    assert not any(a.document == "product/ux-standards.md" for a in found.areas)
    assert "failures/fmea.md#worksheet" in by_id
    assert "data/data-model.md#entities" in by_id  # not applicable documents stay in
    # a custom document without areas: one default area per required section
    assert by_id["ops/runbook.md#alerts"].ask == "default"
    assert by_id["ops/runbook.md#rollback-plan"].ask == "default"
    assert by_id["ops/oncall.md#rota"].ask == "person"
    assert by_id[PERFORMANCE].ask == "person"
    assert by_id["data/data-model.md#retention"].ask == "default"
    order = found.documents
    assert order.index("ops/runbook.md") == order.index("ops/setup-guide.md") + 1
    assert order[-1] == "ops/oncall.md"  # no walk_after: last


def test_config_entries_that_fit_nothing_are_problems(tmp_path: Path) -> None:
    config = {
        "mandatory": {"add": ["ops/missing.md"]},
        "areas": {"goal/problem.md#nope": {"ask": "person"}, STACK: {"ask": "sometimes"}},
    }
    consolidation = scaffold(tmp_path, config)
    problems = coverage.check(consolidation)
    assert len(problems) == 3
    assert any("ops/missing.md" in p for p in problems)
    assert any("goal/problem.md#nope" in p for p in problems)
    assert any(STACK in p and "person or default" in p for p in problems)


# ---------------------------------------------------------------------- the rules


def test_a_clean_record_has_no_problems(consolidation: Path) -> None:
    assert coverage.check(consolidation) == []


def test_a_missing_record_is_one_problem(consolidation: Path) -> None:
    (consolidation / coverage.COVERAGE_FILE).unlink()
    assert coverage.check(consolidation) == [coverage.MISSING]
    assert coverage.counts(consolidation) is None


def test_a_broken_record_is_one_problem(consolidation: Path) -> None:
    (consolidation / coverage.COVERAGE_FILE).write_text("areas: [unclosed")
    (problem,) = coverage.check(consolidation)
    assert "not valid YAML" in problem


def test_every_area_needs_an_entry(consolidation: Path) -> None:
    entries, documents = read_record(consolidation)
    write_record(consolidation, [e for e in entries if e["area"] != STACK], documents)
    (problem,) = coverage.check(consolidation)
    assert STACK in problem and "no entry" in problem


def test_an_entry_for_an_unknown_area(consolidation: Path) -> None:
    entries, documents = read_record(consolidation)
    entries.append({"area": "goal/problem.md#extra", "status": "settled", "basis": "x"})
    write_record(consolidation, entries, documents)
    (problem,) = coverage.check(consolidation)
    assert "goal/problem.md#extra" in problem


def test_status_must_be_one_of_the_four(consolidation: Path) -> None:
    change(consolidation, STACK, status="clear")
    (problem,) = coverage.check(consolidation)
    assert STACK in problem and "'clear'" in problem


@pytest.mark.parametrize("status", ["settled", "inferred"])
def test_settled_and_inferred_need_a_basis(consolidation: Path, status: str) -> None:
    change(consolidation, PERFORMANCE, status=status, basis="")
    (problem,) = coverage.check(consolidation)
    assert PERFORMANCE in problem and "without a basis" in problem


def test_a_default_area_is_never_asked_about(consolidation: Path) -> None:
    change(consolidation, PERFORMANCE, status="needs-person", basis="")
    (problem,) = coverage.check(consolidation)
    assert PERFORMANCE in problem and "default area" in problem


def test_a_default_area_may_wait_on_a_conflict(consolidation: Path) -> None:
    conflict = {"id": "Q-001", "kind": "conflict", "question": "Which?", "area": PERFORMANCE}
    ask(consolidation, PERFORMANCE, conflict)
    assert coverage.check(consolidation) == []


def test_a_gap_question_must_name_its_area(consolidation: Path) -> None:
    write_questions(consolidation, [gap("Q-001", None)])
    (problem,) = coverage.check(consolidation)
    assert "Q-001" in problem and "must name its area" in problem


def test_a_gap_question_for_an_unknown_area(consolidation: Path) -> None:
    write_questions(consolidation, [gap("Q-001", "goal/problem.md#nope")])
    (problem,) = coverage.check(consolidation)
    assert "Q-001" in problem and "unknown area" in problem


def test_a_gap_question_for_an_area_that_is_settled(consolidation: Path) -> None:
    write_questions(consolidation, [gap("Q-001", STACK)])
    (problem,) = coverage.check(consolidation)
    assert "Q-001" in problem and "settled" in problem


def test_a_pending_gap_question_passes(consolidation: Path) -> None:
    ask(consolidation, STACK, gap("Q-001", STACK))
    assert coverage.check(consolidation) == []


def test_one_pending_question_per_area(consolidation: Path) -> None:
    ask(consolidation, STACK, gap("Q-001", STACK), gap("Q-002", STACK))
    (problem,) = coverage.check(consolidation)
    assert STACK in problem and "Q-001, Q-002" in problem


def test_a_multiple_area_holds_several_questions(consolidation: Path) -> None:
    ask(consolidation, UNKNOWNS, *(gap(f"Q-00{n}", UNKNOWNS) for n in (1, 2, 3)))
    assert coverage.check(consolidation) == []


def test_a_conflict_shared_by_two_areas(consolidation: Path) -> None:
    personas = "product/prd.md#personas"
    conflict = {"id": "Q-001", "kind": "conflict", "question": "2 or 3?", "area": STACK}
    ask(consolidation, STACK, conflict)
    change(consolidation, personas, status="needs-person", basis="", questions=["Q-001"])
    assert coverage.check(consolidation) == []


def test_the_cap_counts_one_round(consolidation: Path) -> None:
    eleven = [gap(f"Q-{n:03}", UNKNOWNS, round=1) for n in range(1, 12)]
    ask(consolidation, UNKNOWNS, *eleven)
    (problem,) = coverage.check(consolidation)
    assert "round 1" in problem and "11" in problem and "cap is 10" in problem

    eleven[-1]["round"] = 2  # ten in one round and one in the next
    write_questions(consolidation, eleven)
    assert coverage.check(consolidation) == []


def test_the_cap_counts_answered_questions_too(consolidation: Path) -> None:
    eleven = [gap(f"Q-{n:03}", UNKNOWNS, round=1, answer="yes") for n in range(1, 12)]
    write_questions(consolidation, eleven)
    (problem,) = coverage.check(consolidation)
    assert "cap is 10" in problem


def test_a_listed_question_must_exist(consolidation: Path) -> None:
    change(consolidation, STACK, status="needs-person", basis="", questions=["Q-042"])
    (problem,) = coverage.check(consolidation)
    assert STACK in problem and "Q-042" in problem


def test_every_document_needs_a_hash(consolidation: Path) -> None:
    entries, documents = read_record(consolidation)
    del documents["goal/problem.md"]
    write_record(consolidation, entries, documents)
    (problem,) = coverage.check(consolidation)
    assert "goal/problem.md" in problem and "body hash" in problem


def test_a_document_not_on_disk_needs_no_hash(consolidation: Path) -> None:
    entries, documents = read_record(consolidation)
    del documents["summary.md"]
    write_record(consolidation, entries, documents)
    (consolidation / "summary.md").unlink()
    assert coverage.check(consolidation) == []


def test_questions_from_before_areas_pass(consolidation: Path) -> None:
    old = [
        {"id": "Q-001", "kind": "gap", "question": "Old?", "answer": "yes"},
        {"id": "Q-002", "kind": "conflict", "question": "Old?", "obsolete": True},
        {"id": "Q-003", "kind": "review", "question": "Confirm?"},
        *(
            {"id": f"Q-1{n:02}", "kind": "gap", "question": "Old?", "answer": "x"}
            for n in range(12)
        ),
    ]
    write_questions(consolidation, old)
    assert coverage.check(consolidation) == []


def test_not_applicable_documents_keep_their_entries(tmp_path: Path) -> None:
    consolidation = scaffold(tmp_path, {"not_applicable": {"data/data-model.md": "Stateless"}})
    for area in ("entities", "data-rules", "migrations", "retention"):
        change(consolidation, f"data/data-model.md#{area}", status="not-applicable", basis="")
    assert coverage.check(consolidation) == []


def test_counts_and_their_line(consolidation: Path) -> None:
    change(consolidation, STACK, status="needs-person", basis="")
    change(consolidation, PERFORMANCE, status="inferred", basis="nothing stated")
    found = coverage.counts(consolidation)
    assert found is not None
    total = len(coverage.effective(consolidation).areas)
    assert found == {
        "settled": total - 2,
        "inferred": 1,
        "needs-person": 1,
        "not-applicable": 0,
    }
    line = coverage.counts_line(found)
    assert line == f"Areas: {total - 2} settled, 1 inferred, 1 need a person, 0 not applicable"


# ---------------------------------------------------------------------- bookkeeping


def test_the_record_is_not_part_of_the_fingerprint(tmp_path: Path) -> None:
    git.run_git(tmp_path, "init", "-q")
    consolidation = scaffold(tmp_path)
    before = fingerprint.of_dir(tmp_path)
    change(consolidation, STACK, status="inferred", basis="guess")
    assert fingerprint.of_dir(tmp_path) == before
    (consolidation / "goal/problem.md").write_text("---\nstatus: draft\n---\n# Changed\n")
    assert fingerprint.of_dir(tmp_path) != before


# ---------------------------------------------------------------------- the design summary

SUMMARY = (
    "---\nstatus: approved\nrevision: {revision}\napproved_by: Ana\n"
    "approved_at: '2026-11-25T00:00:00+00:00'\n---\n"
    "# Design\n- **G-1** Fast\n- **G-2** Cheap (withdrawn: out of scope)\n- **C-1** Python\n"
)


def write_summary(consolidation: Path, revision: int = 1, text: str | None = None) -> None:
    body = SUMMARY.format(revision=revision) if text is None else text
    (consolidation / "design-summary.md").write_text(body)


def write_design(
    consolidation: Path, items: list[dict[str, Any]], revision: int | None = 1
) -> None:
    data = yaml.safe_load((consolidation / coverage.COVERAGE_FILE).read_text())
    section: dict[str, Any] = {"items": items}
    if revision is not None:
        section["revision"] = revision
    data["design"] = section
    (consolidation / coverage.COVERAGE_FILE).write_text(yaml.safe_dump(data, sort_keys=False))


def test_every_design_item_needs_an_entry(consolidation: Path) -> None:
    write_summary(consolidation)
    write_design(consolidation, [{"id": "G-1", "covered_by": [PERFORMANCE]}])
    assert coverage.design_problems(consolidation) == [
        {"id": "C-1", "problem": "no entry in coverage.yml design"}
    ]
    assert coverage.check(consolidation) == ["design: C-1: no entry in coverage.yml design"]


def test_only_questions_is_not_yet_covered(consolidation: Path) -> None:
    write_summary(consolidation)
    write_questions(consolidation, [gap("Q-014", None, answer="yes")])
    write_design(
        consolidation,
        [{"id": "G-1", "covered_by": [PERFORMANCE]}, {"id": "C-1", "questions": ["Q-014"]}],
    )
    assert coverage.design_problems(consolidation) == [
        {"id": "C-1", "problem": "only raised as questions (Q-014); not yet covered"}
    ]


def test_revision_mismatch(consolidation: Path) -> None:
    write_summary(consolidation, revision=2)
    items = [{"id": "G-1", "covered_by": [PERFORMANCE]}, {"id": "C-1", "covered_by": [STACK]}]
    write_design(consolidation, items, revision=1)
    assert coverage.design_problems(consolidation) == [
        {
            "id": "-",
            "problem": "coverage.yml design accounts for revision 1; the summary is revision 2",
        }
    ]
    write_design(consolidation, items, revision=None)
    assert coverage.design_problems(consolidation) == [
        {
            "id": "-",
            "problem": "coverage.yml design accounts for revision none; the summary is revision 2",
        }
    ]


def test_covered_by_a_document_or_area(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [
        {"id": "G-1", "covered_by": ["decisions/adr-0003.md"]},
        {"id": "C-1", "covered_by": [STACK, "goal/nowhere.md#x"]},
    ]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {"id": "G-1", "problem": "covered_by decisions/adr-0003.md does not exist"},
        {"id": "C-1", "problem": "covered_by goal/nowhere.md#x does not exist"},
    ]
    (consolidation / "decisions").mkdir(exist_ok=True)
    (consolidation / "decisions/adr-0003.md").write_text("# ADR\n")
    write_design(consolidation, [items[0], {"id": "C-1", "covered_by": [STACK]}])
    assert coverage.design_problems(consolidation) == []


def test_a_covered_by_path_must_stay_under_consolidation(consolidation: Path) -> None:
    write_summary(consolidation)
    (consolidation.parent / "README.md").write_text("# Readme\n")
    items = [{"id": "G-1", "covered_by": ["../README.md"]}, {"id": "C-1", "covered_by": [STACK]}]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {"id": "G-1", "problem": "covered_by ../README.md does not exist"}
    ]


def test_not_applicable_needs_a_reason(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [{"id": "G-1", "not_applicable": "a non-goal"}, {"id": "C-1", "not_applicable": ""}]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {"id": "C-1", "problem": "entry has none of covered_by, questions, not_applicable"}
    ]


def test_a_listed_design_question_must_exist(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [
        {"id": "G-1", "covered_by": [PERFORMANCE], "questions": ["Q-404"]},
        {"id": "C-1", "covered_by": [STACK]},
    ]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {"id": "G-1", "problem": "question Q-404 does not exist"}
    ]


def test_an_entry_for_an_unknown_or_withdrawn_id_is_ignored(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [
        {"id": "G-1", "covered_by": [PERFORMANCE]},
        {"id": "C-1", "covered_by": [STACK]},
        {"id": "G-9", "covered_by": ["nowhere.md"]},
        {"id": "G-2"},  # withdrawn: needs no entry, and a bad one isn't a problem
    ]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == []


def test_no_summary_no_design_problems(consolidation: Path) -> None:
    assert coverage.design_problems(consolidation) == []
    write_design(consolidation, [{"id": "G-1"}], revision=7)
    assert coverage.design_problems(consolidation) == []
    assert coverage.check(consolidation) == []


def test_an_unrecorded_summary_has_no_design_problems(consolidation: Path) -> None:
    unrecorded = SUMMARY.format(revision=1).replace("approved_by: Ana", "approved_by: null")
    write_summary(consolidation, text=unrecorded)
    assert coverage.design_problems(consolidation) == []
    write_summary(
        consolidation, text=SUMMARY.format(revision=1).replace("approved\n", "draft\n", 1)
    )
    assert coverage.design_problems(consolidation) == []


def test_a_recorded_summary_without_a_design_section(consolidation: Path) -> None:
    write_summary(consolidation)
    assert coverage.load(consolidation / coverage.COVERAGE_FILE).design is None
    assert coverage.design_problems(consolidation) == [
        {
            "id": "-",
            "problem": "coverage.yml design accounts for revision none; the summary is revision 1",
        },
        {"id": "G-1", "problem": "no entry in coverage.yml design"},
        {"id": "C-1", "problem": "no entry in coverage.yml design"},
    ]


def test_the_design_section_is_read(consolidation: Path) -> None:
    write_design(
        consolidation,
        [{"id": "O-1", "questions": "Q-014"}, {"id": "N-2", "not_applicable": " a non-goal "}],
        revision=3,
    )
    found = coverage.load(consolidation / coverage.COVERAGE_FILE).design
    assert found == coverage.DesignCoverage(
        3,
        {
            "O-1": coverage.DesignEntry("O-1", (), ("Q-014",), None),
            "N-2": coverage.DesignEntry("N-2", (), (), "a non-goal"),
        },
    )


def test_a_malformed_design_section_is_a_problem(consolidation: Path) -> None:
    write_summary(consolidation)
    data = yaml.safe_load((consolidation / coverage.COVERAGE_FILE).read_text())
    data["design"] = {"revision": 1, "items": [{"covered_by": [STACK]}]}
    (consolidation / coverage.COVERAGE_FILE).write_text(yaml.safe_dump(data))
    (found,) = coverage.design_problems(consolidation)
    assert found["id"] == "-" and "has no `id`" in found["problem"]


def test_an_anchored_target_must_be_an_area(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [
        {"id": "G-1", "covered_by": ["goal/requirements.md#typo"]},
        {"id": "C-1", "covered_by": [PERFORMANCE]},
    ]
    write_design(consolidation, items)
    assert (consolidation / "goal/requirements.md").is_file()
    assert coverage.design_problems(consolidation) == [
        {"id": "G-1", "problem": "covered_by goal/requirements.md#typo does not exist"}
    ]


def test_a_target_with_a_null_byte_is_missing(consolidation: Path) -> None:
    write_summary(consolidation)
    items = [{"id": "G-1", "covered_by": ["a\x00b"]}, {"id": "C-1", "covered_by": [STACK]}]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {"id": "G-1", "problem": "covered_by a\x00b does not exist"}
    ]


@pytest.mark.parametrize(
    "target",
    [
        "design-summary.md",
        "design-summary.next.md",
        "coverage.yml",
        "questions.yml",
        "verdict.yml",
        "./goal/../coverage.yml",
    ],
)
def test_bookkeeping_is_not_coverage(consolidation: Path, target: str) -> None:
    write_summary(consolidation)
    for name in ("design-summary.next.md", "verdict.yml"):
        (consolidation / name).write_text("x\n")
    items = [{"id": "G-1", "covered_by": [target]}, {"id": "C-1", "covered_by": [STACK]}]
    write_design(consolidation, items)
    assert coverage.design_problems(consolidation) == [
        {
            "id": "G-1",
            "problem": f"covered_by {target} is compose bookkeeping, not a consolidation document",
        }
    ]
