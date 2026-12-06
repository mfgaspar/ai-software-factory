"""The built-in ``brainstorming`` workflow end to end on the fake engine, and the foundation lock.

The scripts stand in for ``/consolidation-brainstorming``: turn 1 writes a draft design summary, a
person's message sets it ``approved``; the ``check`` step then approves it (or asks for a fix
turn) and ``commit`` commits it on the consolidation branch.
"""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest
import yaml

from compose.consolidation import design, service
from compose.core.models import RunStatus
from compose.engines.base import EngineOptions, EngineTask
from compose.engines.fake import Act, Script, edit
from compose.repos import git
from compose.runner.errors import RunError
from compose.runner.runner import Runner
from compose.session import store as sessions
from compose.session.mapper import SessionSink
from compose.session.models import ItemKind, SessionItem
from compose.tracking import views
from compose.workflows import loader
from tests.unit.consolidation_helpers import skills
from tests.unit.runner_helpers import Env

SKILL = "consolidation-brainstorming"
SUMMARY = """---
status: {status}
revision: 1
approved_by: null
approved_at: null
---
# Demo: design summary

## Goals

- **G-1** Count words.
{extra}"""
DUPLICATE = "- **G-1** Count lines too.\n"


def _summary(status: str, extra: str = "") -> str:
    return SUMMARY.replace("{status}", status).replace("{extra}", extra)


def _brainstorming() -> loader.LoadedWorkflow:
    return loader.resolve("brainstorming", None)


def _prompts(env: Env) -> list[str]:
    return [task.text for task, _, _ in env.fake.calls]


async def _approved_once(env: Env) -> str:
    """Run a first brainstorming session to approval; return its run id."""
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="Approve?"),
        "approve": Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Done."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming(), {"sources": "docs/idea.md"})
    assert run.status is RunStatus.PAUSED, run.error
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    return run.id


async def test_brainstorming_end_to_end_approves_and_commits(env: Env) -> None:
    run_id = await _approved_once(env)
    run = views.get_run(env.db, run_id)
    assert env.fake.calls[0][0].args == "docs/idea.md"
    workdir = env.worktree(run)
    summary = design.load(workdir / design.DESIGN_FILE)
    assert summary is not None
    assert (summary.status, summary.revision, summary.approved_by) == ("approved", 1, "Rui")
    said = env.files(run).read_state().conversations["talk"]["approved_at"]
    assert said and str(summary.approved_at) == said  # the approving message's time
    assert env.exec_of(run, "check")[-1].output == {"ok": True, "approved": True, "problems": []}
    assert (
        git.git(workdir, "log", "-1", "--format=%s") == f"consolidation: brainstorming run {run_id}"
    )
    sha = env.exec_of(run, "commit")[-1].output["sha"]
    assert sha == git.rev_parse(env.repo_path, "consolidation")
    committed = git.git(workdir, "ls-files", "--", ".consolidation").splitlines()
    assert design.DESIGN_FILE in committed


async def test_format_problem_gets_a_fix_turn_without_a_person(env: Env) -> None:
    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")))
        if task.text.startswith("Fix only the format"):
            return Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Fixed.")
        return Script(edit(design.DESIGN_FILE, _summary("approved", DUPLICATE)))

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error  # no pause for the fix turn
    prompts = _prompts(env)
    assert len(prompts) == 3
    assert prompts[2].startswith("Fix only the format")
    assert "G-1 is a duplicate ID" in prompts[2]
    checks = [row.output for row in env.exec_of(run, "check")]
    assert checks[1] == {"ok": False, "approved": True, "problems": ["G-1 is a duplicate ID"]}
    summary = design.load(env.worktree(run) / design.DESIGN_FILE)
    assert summary is not None and summary.approved_by == "Rui"


async def test_three_failed_fixes_fail_the_run(env: Env) -> None:
    broken = Script(edit(design.DESIGN_FILE, _summary("approved", DUPLICATE)))

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")))
        return broken  # the person's approval and every fix keep the duplicate

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED
    assert "after 3 fix turn(s)" in (run.error or "")
    assert "G-1 is a duplicate ID" in (run.error or "")
    assert len(env.fake.calls) == 5  # skill, the person's turn, three fixes


async def test_revision_bumps_and_keeps_the_approved_file_until_done(env: Env) -> None:
    first = views.get_run(env.db, await _approved_once(env))
    workdir = env.worktree(first)
    approved_bytes = (workdir / design.DESIGN_FILE).read_bytes()

    revised = _summary("approved", "- **G-2** Count lines.\n")
    env.fake.scripts = {
        SKILL: Script(edit(design.NEXT_FILE, _summary("draft", "- **G-2** Count lines.\n"))),
        "approve the revision": Script(edit(design.NEXT_FILE, revised)),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    assert (workdir / design.DESIGN_FILE).read_bytes() == approved_bytes
    draft = design.load(workdir / design.NEXT_FILE)
    assert draft is not None and draft.status == "draft"

    runner.prepare_resume(run.id, message="approve the revision", by="Ana")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    assert not (workdir / design.NEXT_FILE).exists()
    summary = design.load(workdir / design.DESIGN_FILE)
    assert summary is not None
    assert (summary.revision, summary.approved_by, summary.ids) == (2, "Ana", ["G-1", "G-2"])
    assert (
        git.git(workdir, "log", "-1", "--format=%s") == f"consolidation: brainstorming run {run.id}"
    )


async def test_failed_brainstorming_holds_the_foundation_lock(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(fail="engine crashed")}
    runner = env.runner()
    failed = await runner.start(env.repo, _brainstorming())
    assert failed.status is RunStatus.FAILED
    with pytest.raises(RunError) as refused:
        runner.create_run(env.repo, "consolidation")
    message = str(refused.value)
    assert message == (
        f"Brainstorming {failed.id} stopped with an error; continue it with compose brainstorming,"
        f" or compose abort {failed.id}"
    )
    found = service.foundation_run(env.db, env.repo)
    assert found is not None and found.id == failed.id


async def test_failed_consolidation_run_does_not_hold_the_lock(env: Env) -> None:
    env.fake.scripts = {"consolidation": Script(fail="engine crashed")}
    runner = env.runner()
    failed = await runner.start(env.repo, "consolidation")
    assert failed.status is RunStatus.FAILED
    assert service.foundation_run(env.db, env.repo) is None
    assert runner.create_run(env.repo, _brainstorming()).workflow_id == "brainstorming"


async def test_consolidation_and_brainstorming_exclude_each_other(env: Env) -> None:
    consolidation_skills = skills()

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")))
        return consolidation_skills(task, cwd, options)

    env.fake.scripts = scripts
    runner = env.runner()
    consolidation_run = await runner.start(env.repo, "consolidation")  # pauses on the gap question
    assert consolidation_run.status is RunStatus.PAUSED, consolidation_run.error
    with pytest.raises(
        RunError, match=f"active foundation run \\({consolidation_run.id}, consolidation\\)"
    ):
        runner.create_run(env.repo, _brainstorming())
    runner.request_abort(consolidation_run.id)

    brainstorming_run = await runner.start(env.repo, _brainstorming())
    assert brainstorming_run.status is RunStatus.PAUSED, brainstorming_run.error
    with pytest.raises(RunError, match=f"\\({brainstorming_run.id}, brainstorming\\)"):
        runner.create_run(env.repo, "consolidation")


async def test_failed_fixes_leave_a_draft_and_the_next_brainstorming_starts_over(env: Env) -> None:
    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")))
        if task.text == "approve":  # the second brainstorming session's approval is clean
            return Script(edit(design.DESIGN_FILE, _summary("approved")))
        return Script(edit(design.DESIGN_FILE, _summary("approved", DUPLICATE)))

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="approve with the duplicate", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED
    workdir = env.worktree(run)
    committed = git.git(workdir, "show", f"consolidation:{design.DESIGN_FILE}")
    assert "status: draft" in committed  # no approval compose never recorded
    runner.request_abort(run.id)

    again = await runner.start(env.repo, _brainstorming())
    assert again.status is RunStatus.PAUSED, again.error
    state = env.files(again).read_state()
    assert (
        state.conversations["talk"]["file"] == design.DESIGN_FILE
    )  # a first brainstorming session
    assert not (workdir / design.NEXT_FILE).exists()
    runner.prepare_resume(again.id, message="approve", by="Ana")
    again = await runner.execute(again.id)
    assert again.status is RunStatus.COMPLETED, again.error
    summary = design.load(workdir / design.DESIGN_FILE)
    assert summary is not None
    assert (summary.revision, summary.approved_by) == (1, "Ana")


# ------------------------------------------------------------- queued messages


FIX = "Fix only the format"


async def _failed_at_turn_two(env: Env, rerun: Script | None = None) -> str:
    """A brainstorming session whose turn 2 ("Use Postgres") failed once; the rerun gives ``rerun``
    (default: a reply). A fix turn makes the summary clean and approved."""
    calls = {"Use Postgres": 0}

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="What for?")
        if task.text.startswith(FIX):
            return Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Fixed.")
        if task.text == "Use Postgres":
            calls["Use Postgres"] += 1
            if calls["Use Postgres"] == 1:
                return Script(fail="engine crashed")
            if rerun is not None and calls["Use Postgres"] == 2:
                return rerun
        return Script(final_text=f"Noted: {task.text}.")

    env.fake.scripts = scripts
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="Use Postgres", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED, run.error
    return run.id


async def test_a_queued_message_follows_the_rerun_turn(env: Env) -> None:
    run_id = await _failed_at_turn_two(env)
    runner = env.runner()
    runner.queue_message(run_id, "Keep it small", "Ana")
    assert env.files(views.get_run(env.db, run_id)).read_state().queued_message == {
        "text": "Keep it small",
        "by": "Ana",
    }
    runner.prepare_resume(run_id)
    run = await runner.execute(run_id)
    assert run.status is RunStatus.PAUSED, run.error
    assert _prompts(env) == [SKILL, "Use Postgres", "Use Postgres", "Keep it small"]
    said = [
        (m["turn"], m["from"], m.get("by"), m["text"]) for m in views.conversation(env.home, run)
    ]
    assert said[-4:] == [
        (2, "person", "Rui", "Use Postgres"),
        (2, "agent", None, "Noted: Use Postgres."),
        (3, "person", "Ana", "Keep it small"),
        (3, "agent", None, "Noted: Keep it small."),
    ]
    state = env.files(run).read_state()
    assert state.queued_message is None and state.messages == {}
    assert views.waiting_message(env.home, run)["turn"] == 3  # type: ignore[index]


async def test_queue_refuses_a_completed_run_and_an_empty_message(env: Env) -> None:
    run_id = await _approved_once(env)
    runner = env.runner()
    with pytest.raises(RunError, match="completed"):
        runner.queue_message(run_id, "more", "Ana")
    failed = await _failed_at_turn_two(env)
    with pytest.raises(RunError, match="can't be empty"):
        runner.queue_message(failed, "  ", "Ana")
    assert env.files(views.get_run(env.db, failed)).read_state().queued_message is None


async def test_queue_refuses_a_run_that_is_not_a_brainstorming(env: Env) -> None:
    env.fake.scripts = {"consolidation": Script(fail="engine crashed")}
    failed = await env.runner().start(env.repo, "consolidation")
    assert failed.status is RunStatus.FAILED
    with pytest.raises(RunError, match="not a brainstorming session"):
        env.runner().queue_message(failed.id, "x", "Ana")


async def test_a_second_queued_message_is_refused(env: Env) -> None:
    failed = await _failed_at_turn_two(env)
    runner = env.runner()
    runner.queue_message(failed, "Keep it small", "Ana")
    with pytest.raises(RunError) as refused:
        runner.queue_message(failed, "Or large", "Rui")
    assert (
        str(refused.value)
        == f'A message is already queued for brainstorming {failed}: "Keep it small"'
    )
    state = env.files(views.get_run(env.db, failed)).read_state()
    assert state.queued_message == {"text": "Keep it small", "by": "Ana"}


async def test_a_queued_message_is_dropped_when_the_rerun_completes(env: Env) -> None:
    approve = Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Done.")
    failed = await _failed_at_turn_two(env, rerun=approve)
    runner = env.runner()
    runner.queue_message(failed, "Keep it small", "Ana")
    runner.prepare_resume(failed)
    run = await runner.execute(failed)
    assert run.status is RunStatus.COMPLETED, run.error
    assert "Keep it small" not in _prompts(env)
    events = env.files(run).read_events()
    dropped = [e for e in events if e["type"] == "queued_message_dropped"]
    assert [(e["text"], e["by"]) for e in dropped] == [("Keep it small", "Ana")]
    assert env.files(run).read_state().queued_message is None
    assert all(m["text"] != "Keep it small" for m in views.conversation(env.home, run))


async def test_a_queued_message_is_not_used_for_a_fix_turn(env: Env) -> None:
    approve = Script(
        edit(design.DESIGN_FILE, _summary("approved", DUPLICATE)), final_text="Approved."
    )
    failed = await _failed_at_turn_two(env, rerun=approve)
    runner = env.runner()
    runner.queue_message(failed, "Keep it small", "Ana")
    runner.prepare_resume(failed)
    run = await runner.execute(failed)
    assert run.status is RunStatus.COMPLETED, run.error
    prompts = _prompts(env)
    assert prompts[:3] == [SKILL, "Use Postgres", "Use Postgres"]
    assert prompts[3].startswith(FIX) and "Keep it small" not in prompts


async def test_a_queued_message_survives_a_rerun_that_fails_again(env: Env) -> None:
    failed = await _failed_at_turn_two(env, rerun=Script(fail="engine crashed again"))
    runner = env.runner()
    runner.queue_message(failed, "Keep it small", "Ana")
    runner.prepare_resume(failed)
    run = await runner.execute(failed)
    assert run.status is RunStatus.FAILED, run.error
    state = env.files(run).read_state()
    assert state.queued_message == {"text": "Keep it small", "by": "Ana"}
    assert not [e for e in env.files(run).read_events() if e["type"] == "queued_message_dropped"]
    with pytest.raises(RunError, match="already queued"):
        runner.queue_message(failed, "Or large", "Rui")

    runner.prepare_resume(failed)  # "Use Postgres" now gets a reply
    run = await runner.execute(failed)
    assert run.status is RunStatus.PAUSED, run.error
    assert _prompts(env)[-2:] == ["Use Postgres", "Keep it small"]
    said = [
        (m["turn"], m["from"], m.get("by"), m["text"]) for m in views.conversation(env.home, run)
    ]
    assert said[-2:] == [
        (3, "person", "Ana", "Keep it small"),
        (3, "agent", None, "Noted: Keep it small."),
    ]
    assert env.files(run).read_state().queued_message is None


# ------------------------------------------------- compose's own front-matter fields

FORGED = (
    _summary("approved")
    .replace("approved_by: null", "approved_by: Mallory")
    .replace("approved_at: null", "approved_at: '2026-01-01T00:00:00+00:00'")
)


async def test_a_failed_forging_turn_commits_no_recorded_summary(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "approve": Script(edit(design.DESIGN_FILE, FORGED), fail="engine crashed"),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED, run.error
    workdir = env.worktree(run)
    committed = git.git(workdir, "show", f"consolidation:{design.DESIGN_FILE}")
    assert git.git(workdir, "log", "-1", "--format=%s", "consolidation").endswith("(failed)")
    summary, _ = design.parse(committed)
    assert summary is not None and summary.approved_by is None and summary.approved_at is None
    assert "Mallory" not in committed


async def test_a_revision_turn_cannot_change_the_recorded_summary(env: Env) -> None:
    first = views.get_run(env.db, await _approved_once(env))
    workdir = env.worktree(first)
    approved_bytes = (workdir / design.DESIGN_FILE).read_bytes()
    env.fake.scripts = {
        SKILL: Script(edit(design.NEXT_FILE, _summary("draft", "- **G-2** Count lines.\n"))),
        "edit the recorded one": Script(edit(design.DESIGN_FILE, FORGED), final_text="Done."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="edit the recorded one", by="Ana")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    assert (workdir / design.DESIGN_FILE).read_bytes() == approved_bytes
    events = [e["type"] for e in env.files(run).read_events()]
    assert events.count("recorded_summary_restored") == 1


# --------------------------------------------------------------- the turn limit


def _capped(env: Env, turns: int) -> loader.LoadedWorkflow:
    """The built-in brainstorming with its conversation capped at ``turns`` turns."""
    source = Path(loader.__file__).parent / "builtins" / "brainstorming" / "workflow.yml"
    text = source.read_text()
    assert "max_iterations: 500" in text
    path = env.tmp / "brainstorming.yml"
    path.write_text(text.replace("max_iterations: 500", f"max_iterations: {turns}"))
    return loader.load_path(path, "builtin")


async def test_running_out_of_turns_without_approval_fails_the_run(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="What for?"),
        "Use Postgres": Script(final_text="Noted."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _capped(env, 2))
    assert run.status is RunStatus.PAUSED, run.error
    runner.prepare_resume(run.id, message="Use Postgres", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED, run.error
    assert run.error is not None
    assert "without an approved design summary" in run.error
    assert f"compose abort {run.id}" in run.error
    assert env.exec_of(run, "commit") == []
    workdir = env.worktree(run)
    assert "status: draft" in git.git(workdir, "show", f"consolidation:{design.DESIGN_FILE}")


async def test_approval_on_the_last_turn_completes(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "approve": Script(edit(design.DESIGN_FILE, _summary("approved"))),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _capped(env, 2))
    runner.prepare_resume(run.id, message="approve", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    assert design.is_recorded(env.worktree(run) / design.DESIGN_FILE)


# ------------------------------------------------------- what a stopped run commits


def _committed(workdir: Path, path: str) -> str:
    return git.git(workdir, "show", f"consolidation:{path}")


async def test_a_paused_first_turn_commits_its_draft(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")))}
    run = await env.runner().start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    workdir = env.worktree(run)
    assert _committed(workdir, design.DESIGN_FILE) == _summary("draft").rstrip("\n")
    subject = git.git(workdir, "log", "-1", "--format=%s", "consolidation")
    assert subject == f"consolidation: brainstorming run {run.id} (paused)"


async def test_an_aborted_brainstorming_keeps_its_draft_on_the_consolidation_branch(
    env: Env,
) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")))}
    runner = env.runner()
    run = await runner.start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    assert runner.request_abort(run.id).status is RunStatus.ABORTED
    workdir = env.worktree(run)
    assert _committed(workdir, design.DESIGN_FILE) == _summary("draft").rstrip("\n")


async def _abort_mid_turn(env: Env, run_id: str, message: str, marker: str) -> None:
    """Send ``message`` and abort the run while its turn is still running, once the turn
    has written ``marker`` into the working file."""
    runner = env.runner()
    runner.prepare_resume(run_id, message=message, by="Rui")
    task = asyncio.create_task(runner.execute(run_id))
    workdir = env.worktree(views.get_run(env.db, run_id))
    working = (
        workdir
        / env.files(views.get_run(env.db, run_id)).read_state().conversations["talk"]["file"]
    )
    for _ in range(500):
        await asyncio.sleep(0.02)
        if working.exists() and marker in working.read_text():
            break
    assert marker in working.read_text(), "the turn never wrote"
    runner.request_abort(run_id)
    finished = await asyncio.wait_for(task, timeout=5)
    assert finished.status is RunStatus.ABORTED, finished.error


def _slow(*acts: list[Act]) -> Script:
    return Script([a for group in acts for a in group] + [Act(sleep=10)])


async def test_a_brainstorming_aborted_mid_turn_commits_what_the_turn_wrote(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "more": _slow(edit(design.DESIGN_FILE, _summary("draft", "- **G-2** Count lines.\n"))),
    }
    run = await env.runner().start(env.repo, _brainstorming())
    await _abort_mid_turn(env, run.id, "more", "G-2")
    workdir = env.worktree(run)
    assert "G-2" in _committed(workdir, design.DESIGN_FILE)
    subject = git.git(workdir, "log", "-1", "--format=%s", "consolidation")
    assert subject == f"consolidation: brainstorming run {run.id} (aborted)"


async def test_an_aborted_revision_keeps_the_recorded_summary_and_commits_next(
    env: Env,
) -> None:
    first = views.get_run(env.db, await _approved_once(env))
    workdir = env.worktree(first)
    recorded = _committed(workdir, design.DESIGN_FILE)
    recorded_bytes = (workdir / design.DESIGN_FILE).read_bytes()
    env.fake.scripts = {
        SKILL: Script(edit(design.NEXT_FILE, _summary("draft", "- **G-2** Count lines.\n"))),
        "more": _slow(  # the recorded file first: G-3 in .next.md means both are written
            edit(design.DESIGN_FILE, FORGED),
            edit(design.NEXT_FILE, _summary("draft", "- **G-3** Count bytes.\n")),
        ),
    }
    run = await env.runner().start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    await _abort_mid_turn(env, run.id, "more", "G-3")
    assert (workdir / design.DESIGN_FILE).read_bytes() == recorded_bytes
    assert _committed(workdir, design.DESIGN_FILE) == recorded
    assert "G-3" in _committed(workdir, design.NEXT_FILE)
    events = [e["type"] for e in env.files(run).read_events()]
    assert "recorded_summary_restored" in events
    subject = git.git(workdir, "log", "-1", "--format=%s", "consolidation")
    assert subject == f"consolidation: brainstorming run {run.id} (aborted)"


# ------------------------------------------------------------------ review and handoff

REVIEW = "consolidation-brainstorming-review"
HANDOFF = "The summary is ready.\n\n```compose-handoff\n```"
READY = "Tightened two items.\n\nREVIEW: READY\n- Reworded G-1\n- Added N-1\n"
REVIEWED = "\n## Non-goals\n\n- **N-1** No GUI.\n"


def _with_sink(env: Env) -> Runner:
    """A runner whose events also go into the repo's session thread."""
    runner = env.runner()
    sink = SessionSink(env.db, env.home)

    def both(event: dict[str, Any]) -> None:
        env.events.append(event)
        sink(event)

    runner.on_event = both
    return runner


def _thread(env: Env, kind: ItemKind) -> list[SessionItem]:
    session = sessions.active_session(env.db, env.repo, create=False)
    assert session is not None
    return [i for i in sessions.items(env.db, session.id) if i.kind is kind]


def _review_scripts(review: Script, fix: Script | None = None) -> Any:
    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="What else?")
        if task.text == REVIEW:
            return review
        if task.text.startswith("Fix only the format") and fix is not None:
            return fix
        if task.text == "ready":
            return Script(final_text=HANDOFF)
        return Script(final_text=f"Noted: {task.text}.")

    return scripts


async def _to_review(env: Env, runner: Runner) -> str:
    """A brainstorming whose second turn (Rui's "ready") proposes the handoff; its run id."""
    run = await runner.start(env.repo, _brainstorming())
    assert run.status is RunStatus.PAUSED, run.error
    runner.prepare_resume(run.id, message="ready", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    return run.id


async def test_handoff_block_runs_review_then_posts_handoff_card(env: Env) -> None:
    review = Script(edit(design.DESIGN_FILE, _summary("draft", REVIEWED)), final_text=READY)
    env.fake.scripts = _review_scripts(review)
    runner = _with_sink(env)
    run = views.get_run(env.db, await _to_review(env, runner))

    assert _prompts(env) == [SKILL, "ready", REVIEW]
    args = env.fake.calls[2][0].args or ""
    assert args.startswith(design.DESIGN_FILE)  # the working file it reviews
    assert "Rui: ready" in args and HANDOFF in args  # the conversation so far
    assert views.waiting_message(env.home, run) is None
    waiting = views.waiting_handoff(env.home, run)
    assert waiting is not None
    assert (waiting["step_id"], waiting["kind"], waiting["handoff"]) == ("talk", "handoff", 1)
    assert waiting["fixes"] == ["Reworded G-1", "Added N-1"]
    summary = design.load(env.worktree(run) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "draft"  # only the card's Start approves
    (card,) = _thread(env, ItemKind.HANDOFF)
    assert card.run_id == run.id
    assert card.payload["decision"] is None
    assert card.payload["summary_revision"] == 1
    assert card.payload["recap_markdown"].startswith("# Demo: design summary")
    assert "**N-1** No GUI." in card.payload["recap_markdown"]
    assert "status:" not in card.payload["recap_markdown"]
    replies = _thread(env, ItemKind.REPLY)
    assert replies[-1].payload["handoff_requested"] is True
    labels = [i.payload["label"] for i in _thread(env, ItemKind.ACTIVITY)]
    assert "Reviewing the design" in labels

    runner.prepare_resume(run.id)  # resumed without a decision: it waits again, no new card
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED
    assert len(_thread(env, ItemKind.HANDOFF)) == 1
    with pytest.raises(RunError, match="not waiting for a message"):
        runner.prepare_resume(run.id, message="start it", by="Rui")  # a message never decides


async def test_review_question_returns_to_brainstorming(env: Env) -> None:
    asked = (
        "One thing only you can say.\n\n"
        "```compose-question\nselect: text\nprompt: Who uses it?\n```"
    )
    env.fake.scripts = _review_scripts(Script(final_text=asked))
    runner = _with_sink(env)
    run = views.get_run(env.db, await _to_review(env, runner))

    waiting = views.waiting_message(env.home, run)
    assert waiting is not None and waiting["turn"] == 2  # back to the conversation
    assert views.waiting_handoff(env.home, run) is None
    assert _thread(env, ItemKind.HANDOFF) == []
    card = _thread(env, ItemKind.QUESTION)[-1]
    assert card.payload["source"] == "brainstorming" and card.payload["prompt"] == "Who uses it?"
    assert _thread(env, ItemKind.REPLY)[-1].payload["text"] == "One thing only you can say."

    runner.prepare_resume(run.id, message="Teachers", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    told = _prompts(env)[-1]
    assert "Who uses it?" in told and "Teachers" in told  # the talk sees what was asked
    waiting = views.waiting_message(env.home, run)
    assert waiting is not None and waiting["turn"] == 3


async def test_review_fixes_are_listed_on_card(env: Env) -> None:
    broken = _summary("draft", "- **G-1** Count lines too.\n")  # a duplicate ID
    review = Script(edit(design.DESIGN_FILE, broken), final_text=READY)
    fix = Script(edit(design.DESIGN_FILE, _summary("draft", REVIEWED)), final_text="Fixed.")
    env.fake.scripts = _review_scripts(review, fix)
    runner = _with_sink(env)
    run = views.get_run(env.db, await _to_review(env, runner))

    prompts = _prompts(env)
    assert prompts[:3] == [SKILL, "ready", REVIEW]
    assert prompts[3].startswith("Fix only the format") and "G-1 is a duplicate ID" in prompts[3]
    assert len(prompts) == 4  # the clean check after the fix posts the card
    assert views.waiting_handoff(env.home, run) is not None
    (card,) = _thread(env, ItemKind.HANDOFF)
    assert card.payload["fixes"] == ["Reworded G-1", "Added N-1"]
    assert "Count lines too" not in card.payload["recap_markdown"]


async def test_review_cannot_change_the_recorded_summary_or_compose_fields(env: Env) -> None:
    first = views.get_run(env.db, await _approved_once(env))
    workdir = env.worktree(first)
    recorded_bytes = (workdir / design.DESIGN_FILE).read_bytes()
    recorded = design.load(workdir / design.DESIGN_FILE)
    assert recorded is not None
    revised = _summary("draft", "- **G-2** Count lines.\n")
    forged_next = (
        revised.replace("revision: 1", "revision: 7")
        .replace("approved_by: null", "approved_by: Mallory")
        .replace("status: draft", "status: approved")
    )
    review = Script(
        [*edit(design.DESIGN_FILE, FORGED), *edit(design.NEXT_FILE, forged_next)],
        final_text=READY,
    )

    def scripts(task: EngineTask, cwd: Path, options: EngineOptions) -> Script:
        if task.text == SKILL:
            return Script(edit(design.NEXT_FILE, revised), final_text="What changes?")
        if task.text == REVIEW:
            return review
        return Script(final_text=HANDOFF)

    env.fake.scripts = scripts
    run = views.get_run(env.db, await _to_review(env, _with_sink(env)))

    assert views.waiting_handoff(env.home, run) is not None
    assert (workdir / design.DESIGN_FILE).read_bytes() == recorded_bytes
    working = design.load(workdir / design.NEXT_FILE)
    assert working is not None
    assert (working.status, working.revision, working.approved_by) == (
        "draft",
        recorded.revision,
        recorded.approved_by,
    )
    assert "G-2" in (workdir / design.NEXT_FILE).read_text()  # its body edits stand
    events = [e["type"] for e in env.files(run).read_events()]
    assert "recorded_summary_restored" in events and "design_fields_restored" in events
    (card,) = _thread(env, ItemKind.HANDOFF)
    assert card.payload["summary_revision"] == recorded.revision + 1


async def test_a_brainstorming_without_a_review_step_ignores_the_handoff_block(env: Env) -> None:
    env.fake.scripts = _review_scripts(Script(final_text=READY))
    runner = _with_sink(env)
    run = await runner.start(env.repo, _brainstorming())
    saved = env.files(run).definition  # the run's own copy, as created before the reviewer
    body = yaml.safe_load(saved.read_text())
    loop = body["steps"][0]
    loop["steps"] = [s for s in loop["steps"] if s["id"] != "handoff"]
    saved.write_text(yaml.safe_dump(body, sort_keys=False))
    runner.prepare_resume(run.id, message="ready", by="Rui")
    run = await runner.execute(run.id)

    assert run.status is RunStatus.PAUSED, run.error
    waiting = views.waiting_message(env.home, run)
    assert waiting is not None and waiting["turn"] == 2  # waits for the next message
    assert REVIEW not in _prompts(env)
    assert [r.payload["text"] for r in _thread(env, ItemKind.REPLY)] == [
        "What else?",
        "The summary is ready.",
    ]
    assert _thread(env, ItemKind.HANDOFF) == []


async def test_a_fix_turn_after_start_keeps_the_approval_whoever_spoke_last(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Start is the approval. A fix turn after it, when the last message came from someone
    who may not approve, must not put the summary back to draft (the run would wait for a
    message instead of starting Fidelity Review)."""
    from compose.runner.steps import consolidation as consolidation_step

    review = Script(edit(design.DESIGN_FILE, _summary("draft", REVIEWED)), final_text=READY)
    fix = Script(
        edit(design.DESIGN_FILE, _summary("approved", REVIEWED)), final_text="Nothing to change."
    )
    env.fake.scripts = _review_scripts(review, fix)
    real = consolidation_step._design_problems
    seen: list[bool] = []

    def problems(rc: Any, row: Any, path: Path) -> list[str]:
        if design.is_approved(path) and not seen:
            seen.append(True)
            return ["G-1 is a duplicate ID"]
        return real(rc, row, path)

    monkeypatch.setattr(consolidation_step, "_design_problems", problems)
    runner = _with_sink(env)
    run = await runner.start(env.repo, _brainstorming())
    runner.prepare_resume(run.id, message="ready", by="Ana", can_approve=False)
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    runner.prepare_resume(run.id, handoff="start", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    assert _prompts(env)[-1].startswith("Fix only the format")
    summary = design.load(env.worktree(run) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "approved"
