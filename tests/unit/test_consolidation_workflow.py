"""The built-in ``consolidation`` and ``consolidation-validate`` workflows, end to end on the fake
engine.

The scripts stand in for the skills: ``/consolidation draft`` writes a PRD and a gap question,
``/consolidation apply`` raises a review question until one is answered, ``compose-constitution``
writes the constitution and ``consolidation-validate`` passes when nothing is pending.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import pytest
import yaml

from compose.consolidation import constitution, fingerprint, questions, verdict
from compose.consolidation.questions import Question
from compose.core.models import Run, RunStatus
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import Script
from compose.repos import git
from compose.runner.errors import InputError
from compose.workflows import loader
from tests.unit.consolidation_helpers import APPROVAL, GAP, QFILE, ScriptFor, skills
from tests.unit.runner_helpers import Env, interaction


def _workflow(name: str = "consolidation") -> loader.LoadedWorkflow:
    return loader.resolve(name, None)


def _answer(env: Env, run: Run, answers: dict[str, str]) -> None:
    questions.record(env.worktree(run) / QFILE, answers, "pat", datetime.now(UTC))


def _called(env: Env) -> list[str]:
    return [f"{task.text} {task.args or ''}".strip() for task, _, _ in env.fake.calls]


def _output(env: Env, run: Run, step_id: str) -> dict[str, object]:
    return env.exec_of(run, step_id)[-1].output


async def test_mixed_pauses_then_passes_and_merges(env: Env) -> None:
    env.fake.scripts = skills()
    runner = env.runner()
    run = await runner.start(env.repo, _workflow(), {"sources": "docs/prd.md"})
    assert run.status is RunStatus.PAUSED, run.error
    assert env.fake.calls[0][0].args == "docs/prd.md draft"

    _answer(env, run, {"Q-001": "3"})
    run = await runner.resume(run.id)
    assert run.status is RunStatus.PAUSED, run.error  # apply raised the review question
    _answer(env, run, {"Q-002": "confirm"})
    run = await runner.resume(run.id)
    assert run.status is RunStatus.COMPLETED, run.error

    assert _called(env) == [
        "consolidation docs/prd.md draft",
        "consolidation apply",
        "consolidation apply",
        "consolidation-validate",
    ]
    workdir = env.worktree(run)
    fp = fingerprint.of_dir(workdir)
    assert _output(env, run, "verdict")["result"] == "PASS"
    stamped = constitution.read_text((workdir / constitution.CONSTITUTION_FILE).read_text())
    assert stamped == fp
    committed = git.git(workdir, "ls-files", "--", ".compose/memory").splitlines()
    assert committed == [".compose/memory/.published", ".compose/memory/constitution.md"]
    sha = _output(env, run, "commit")["sha"]
    assert sha == git.rev_parse(env.repo_path, "consolidation")
    assert git.git(workdir, "log", "-1", "--format=%s") == f"consolidation: mixed run {run.id}"
    assert _output(env, run, "merge") == {"merged": True, "pending_reason": None}
    assert git.rev_parse(env.repo_path, "main") == sha
    recorded = verdict.read_ref(env.repo_path, "main")
    assert recorded is not None and recorded.verdict.passed and recorded.fingerprint == fp


async def test_auto_never_pauses_and_fails_without_merging(env: Env) -> None:
    env.fake.scripts = skills()
    main = git.rev_parse(env.repo_path, "main")
    run = await env.runner().start(env.repo, _workflow(), {"mode": "auto"})
    assert run.status is RunStatus.COMPLETED, run.error
    assert _called(env) == [
        "consolidation draft",
        "consolidation-validate",
    ]
    assert _output(env, run, "verdict")["result"] == "FAIL"
    assert _output(env, run, "verdict")["incomplete"] == 1
    assert _output(env, run, "merge")["merged"] is False
    assert git.rev_parse(env.repo_path, "main") == main
    assert (
        git.git(env.worktree(run), "log", "-1", "--format=%s")
        == f"consolidation: auto run {run.id}"
    )


def test_mode_must_be_mixed_or_auto(env: Env) -> None:
    with pytest.raises(InputError, match="not one of: mixed, auto"):
        env.runner().create_run(env.repo, _workflow(), {"mode": "interactive"})


async def test_only_approvals_pending_completes_with_fail(env: Env) -> None:
    drafted = [{**GAP, "answer": "3"}, {"id": "Q-002", "kind": "review", "question": "Ok?"}]
    drafted[1]["answer"] = "confirm"
    env.fake.scripts = skills(drafted=[*drafted, APPROVAL])
    run = await env.runner().start(env.repo, _workflow())
    assert run.status is RunStatus.COMPLETED, run.error
    assert len(env.exec_of(run, "apply")) == 1
    assert _output(env, run, "count") == {"answered": 0, "pending": 1, "holding": 0}
    assert _output(env, run, "verdict") == {
        **_output(env, run, "verdict"),
        "result": "FAIL",
        "incomplete": 1,
    }
    assert _output(env, run, "merge")["merged"] is False


async def test_loop_stops_after_four_rounds(env: Env) -> None:
    env.fake.scripts = skills(always_ask=True)

    def ask(q: Question) -> str:
        return "yes"

    run = await env.runner(interaction=interaction(ask_question=ask)).start(env.repo, _workflow())
    assert run.status is RunStatus.COMPLETED, run.error
    assert len(env.exec_of(run, "apply")) == 4
    assert _output(env, run, "rounds") == {"iterations": 4, "exhausted": True}
    assert _output(env, run, "count")["holding"] == 1  # still pending, left in the file
    assert _output(env, run, "verdict")["result"] == "FAIL"


# ------------------------------------------------------------------ consolidation-validate


def _commit_foundation(env: Env, marker: str | None) -> None:
    """Commit a consolidation foundation on main, with a constitution stamped with ``marker``."""
    root = env.repo_path
    (root / ".consolidation/product").mkdir(parents=True)
    (root / ".consolidation/product/prd.md").write_text("# PRD\n")
    (root / ".compose/memory").mkdir(parents=True)
    body = "# Hand-made constitution\n"
    head = f"{constitution.marker(marker)}\n" if marker else ""
    (root / constitution.CONSTITUTION_FILE).write_text(head + body)
    git.git(root, "add", ".consolidation", ".compose")
    git.git(root, "commit", "-q", "-m", "foundation")


def _validate_only(result: str) -> ScriptFor:
    def script(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == "consolidation-validate":
            return Script(final_text=f"Checked.\n{result}")
        return Script()

    return script


async def test_validate_publishes_memory_on_pass(env: Env) -> None:
    _commit_foundation(env, "stale")
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    assert _called(env) == ["consolidation-validate"]  # publishing calls no model
    workdir = env.worktree(run)
    fp = fingerprint.of_dir(workdir)
    assert _output(env, run, "verdict")["constitution_current"] is False
    assert constitution.read_ref(env.repo_path, "main") == fp
    index = (workdir / constitution.CONSTITUTION_FILE).read_text()
    assert "# Project memory" in index and "Hand-made" not in index
    assert (workdir / ".compose/memory/.published").read_text() == "constitution.md\n"
    assert git.git(workdir, "log", "-1", "--format=%s") == f"consolidation: validate run {run.id}"
    assert _output(env, run, "merge")["merged"] is True


async def test_validate_publishes_even_when_the_index_is_current(env: Env) -> None:
    """A current stamp doesn't skip publishing: a compose upgrade may change the files."""
    _commit_foundation(env, None)
    fp = fingerprint.of_ref(env.repo_path, "main")
    path = env.repo_path / constitution.CONSTITUTION_FILE
    path.write_text(f"{constitution.marker(fp)}\n# Written by an older compose\n")
    git.git(env.repo_path, "commit", "-q", "-am", "stamp")
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    assert _called(env) == ["consolidation-validate"]
    assert _output(env, run, "verdict")["constitution_current"] is True
    assert _output(env, run, "memory")["fingerprint"] == fp
    index = (env.worktree(run) / constitution.CONSTITUTION_FILE).read_text()
    assert "# Project memory" in index and "older compose" not in index


async def test_validate_refuses_a_legacy_constitution_until_published(env: Env) -> None:
    """A model-written constitution (old marker) isn't current, whatever its fingerprint."""
    _commit_foundation(env, None)
    fp = fingerprint.of_ref(env.repo_path, "main")
    path = env.repo_path / constitution.CONSTITUTION_FILE
    path.write_text(f"<!-- generated-from-clarity: {fp} -->\n# Constitution\n")
    git.git(env.repo_path, "commit", "-q", "-am", "legacy")
    assert constitution.is_legacy(path.read_text())
    assert constitution.read_ref(env.repo_path, "main") is None
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    assert constitution.read_ref(env.repo_path, "main") == fp


async def test_validate_leaves_the_constitution_alone_on_fail(env: Env) -> None:
    _commit_foundation(env, "stale")
    main = git.rev_parse(env.repo_path, "main")
    env.fake.scripts = _validate_only("CONSOLIDATION: FAIL (2 incomplete)")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    assert _called(env) == ["consolidation-validate"]
    kept = (env.worktree(run) / constitution.CONSTITUTION_FILE).read_text()
    assert "Hand-made" in kept  # nothing is published on FAIL
    assert _output(env, run, "merge")["merged"] is False
    assert git.rev_parse(env.repo_path, "main") == main


def test_engine_steps_may_run_the_hash_command() -> None:
    """Headless consolidation steps hash bodies with the manifest's awk | git hash-object."""
    from compose.workflows import loader

    for workflow_id in ("consolidation", "consolidation-validate"):
        loaded = loader.resolve(workflow_id, None)
        for _, step, _ in loaded.definition.iter_steps():
            if getattr(step, "command", None) is None:
                continue
            tools = step.engine_options["allowed_tools"]  # type: ignore[attr-defined]
            assert "Bash(awk:*)" in tools and "Bash(git hash-object:*)" in tools, step.id


def test_draft_and_apply_are_checked_and_may_run_the_check() -> None:
    """The skill checks its own record with ``compose consolidation check``; compose checks it
    again after ``draft`` and after each ``apply``."""
    steps = {step.id: step for _, step, _ in _workflow().definition.iter_steps()}
    for engine_step, check in (("draft", "check-draft"), ("apply", "check-apply")):
        tools = steps[engine_step].engine_options["allowed_tools"]  # type: ignore[attr-defined]
        assert "Bash(compose consolidation check:*)" in tools
        assert steps[check].action == "check-questions"  # type: ignore[attr-defined]
    order = list(steps)
    assert order.index("check-draft") == order.index("draft") + 1
    assert order.index("apply") < order.index("check-apply") < order.index("count")


# ------------------------------------------------------------------ the design summary

SUMMARY = (
    "---\nstatus: approved\nrevision: 1\napproved_by: Ana\n"
    "approved_at: '2026-11-25T00:00:00+00:00'\n---\n# Design\n- **G-1** Fast\n- **C-1** Python\n"
)
DESIGN_RECORD = (
    "design:\n  revision: 1\n  items:\n    - id: G-1\n      covered_by: [product/prd.md]\n"
)


def _commit_design(env: Env) -> None:
    root = env.repo_path
    (root / ".consolidation/design-summary.md").write_text(SUMMARY)
    (root / ".consolidation/coverage.yml").write_text(f"areas: []\n{DESIGN_RECORD}")
    git.git(root, "add", ".consolidation")
    git.git(root, "commit", "-q", "-m", "design summary")


async def test_model_pass_becomes_fail_on_design_problems(env: Env) -> None:
    _commit_foundation(env, "stale")
    _commit_design(env)
    main = git.rev_parse(env.repo_path, "main")
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    problems = [{"id": "C-1", "problem": "no entry in coverage.yml design"}]
    output = _output(env, run, "verdict")
    assert output["result"] == "FAIL" and output["incomplete"] == 1
    assert output["design_problems"] == problems
    recorded = verdict.from_text((env.worktree(run) / verdict.VERDICT_FILE).read_text())
    assert recorded is not None
    assert recorded.verdict == verdict.Verdict("FAIL", 1, tuple(problems))
    (event,) = [e for e in env.events if e["type"] == "consolidation_verdict"]
    assert event["result"] == "FAIL" and event["design_problems"] == 1
    assert _output(env, run, "merge")["merged"] is False
    assert git.rev_parse(env.repo_path, "main") == main


async def test_a_stale_design_revision_fails_without_counting_an_item(env: Env) -> None:
    _commit_foundation(env, "stale")
    root = env.repo_path
    (root / ".consolidation/design-summary.md").write_text(
        SUMMARY.replace("revision: 1", "revision: 2")
    )
    items = "    - id: C-1\n      covered_by: [product/prd.md]\n"
    (root / ".consolidation/coverage.yml").write_text(f"areas: []\n{DESIGN_RECORD}{items}")
    git.git(root, "add", ".consolidation")
    git.git(root, "commit", "-q", "-m", "design summary, revision 2")
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    output = _output(env, run, "verdict")
    assert output["result"] == "FAIL" and output["incomplete"] == 0
    assert [p["id"] for p in output["design_problems"]] == ["-"]


async def test_verdict_file_unchanged_without_summary(env: Env) -> None:
    _commit_foundation(env, "stale")
    env.fake.scripts = _validate_only("CONSOLIDATION: PASS")
    run = await env.runner().start(env.repo, _workflow("consolidation-validate"))
    assert run.status is RunStatus.COMPLETED, run.error
    data = yaml.safe_load((env.worktree(run) / verdict.VERDICT_FILE).read_text())
    assert list(data) == ["result", "incomplete", "fingerprint", "run_id", "at"]
    assert "design_problems" not in _output(env, run, "verdict")
    (event,) = [e for e in env.events if e["type"] == "consolidation_verdict"]
    assert "design_problems" not in event
    assert _output(env, run, "merge")["merged"] is True
