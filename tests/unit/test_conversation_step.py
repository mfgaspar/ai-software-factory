"""The ``conversation`` step: one engine turn per person message, resuming the session."""

from __future__ import annotations

import textwrap
from typing import Any

import pytest

from compose.consolidation import design
from compose.core.models import RunStatus, StepExec
from compose.engines.fake import FakeEngine, Script, edit
from compose.runner import runner as runner_module
from compose.runner.context import Scope
from compose.runner.errors import RunError
from compose.runner.steps import questions
from compose.runner.steps.base import Outcome
from compose.tracking import views
from compose.workflows import loader
from compose.workflows.loader import WorkflowError
from tests.unit.runner_helpers import Env, interaction

SKILL = "consolidation-brainstorming"
BODY = """
workflow:
  id: talk-test
  name: Talk
  scope: repo
inputs: {opening: {type: string, default: ""}}
steps:
  - id: loop
    type: do-while
    condition: "{{ not steps.talk.output.approved }}"
    max_iterations: 10
    steps:
      - id: talk
        type: conversation
        command: consolidation-brainstorming
        input: {args: "{{ inputs.opening }}"}
"""

SUMMARY = """---
status: {status}
revision: 1
approved_by: null
approved_at: null
---
# Demo: design summary

## Goals

- **G-1** Count words.
"""


def _builtin(env: Env, body: str = BODY) -> loader.LoadedWorkflow:
    path = env.tmp / "builtin.yml"
    path.write_text(textwrap.dedent(body))
    return loader.load_path(path, "builtin")


def _summary(status: str) -> str:
    return SUMMARY.replace("{status}", status)


def _conversation(env: Env, run_id: str) -> list[tuple[int, str, str | None, str]]:
    run = views.get_run(env.db, run_id)
    return [
        (m["turn"], m["from"], m.get("by"), m["text"]) for m in views.conversation(env.home, run)
    ]


async def test_pauses_for_a_message_and_resumes_the_session(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="What for?"),
        "Use Postgres": Script(final_text="Noted: Postgres."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env), {"opening": "docs/idea.md"})
    assert run.status is RunStatus.PAUSED, run.error
    task, _, options = env.fake.calls[0]
    assert (task.kind, task.text, task.args) == ("skill", SKILL, "docs/idea.md")
    assert options.resume_session is None
    waiting = views.run_detail(env.db, env.home, run.id)["waiting"]
    assert waiting["step_id"] == "talk"
    assert waiting["kind"] == "message"
    assert waiting["turn"] == 1
    assert waiting["reply"] == "What for?"

    runner.prepare_resume(run.id, message="Use Postgres", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    assert len(env.fake.calls) == 2
    task, _, options = env.fake.calls[1]
    assert (task.kind, task.text) == ("prompt", "Use Postgres")
    assert options.resume_session == "fake-session"
    assert _conversation(env, run.id) == [
        (1, "person", "compose-test", "docs/idea.md"),  # the opening, from the run's starter
        (1, "agent", None, "What for?"),
        (2, "person", "Rui", "Use Postgres"),
        (2, "agent", None, "Noted: Postgres."),
    ]
    waiting = views.run_detail(env.db, env.home, run.id)["waiting"]
    assert (waiting["turn"], waiting["reply"]) == (2, "Noted: Postgres.")


async def test_the_opening_is_logged_once_as_turn_one(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(fail="engine crashed"),
        "Use Postgres": Script(final_text="Noted."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env), {"opening": "A word counter"})
    assert run.status is RunStatus.FAILED, run.error
    env.fake.scripts[SKILL] = Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="Ok?")
    runner.prepare_resume(run.id)
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    by = views.get_run(env.db, run.id).started_by or questions.answerer(env.worktree(run))
    assert _conversation(env, run.id) == [
        (1, "person", by, "A word counter"),
        (1, "agent", None, "Ok?"),
    ]


async def test_no_opening_logs_no_person_message_on_turn_one(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="?")}
    run = await env.runner().start(env.repo, _builtin(env), {"opening": "  "})
    assert run.status is RunStatus.PAUSED, run.error
    assert _conversation(env, run.id) == [(1, "agent", None, "?")]


async def test_person_approval_completes_the_step(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="Approve?"),
        "Looks good": Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Done."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    runner.prepare_resume(run.id, message="Looks good", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    output = env.exec_of(run, "talk")[-1].output
    assert output == {
        "turn": 2,
        "approved": True,
        "session_id": "fake-session",
        "reply": "Done.",
        "file": design.DESIGN_FILE,
        "handoff_requested": False,
        "conversation": "",
    }
    conv = env.files(run).read_state().conversations["talk"]
    assert conv["approved_by"] == "Rui"


async def test_interactive_message_is_asked(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), final_text="Approve?"),
        "yes": Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Done."),
    }
    asked: list[str] = []

    def ask(reply: str) -> str | None:
        asked.append(reply)
        return "yes"

    run = await env.runner(interaction=interaction(ask_message=ask)).start(env.repo, _builtin(env))
    assert run.status is RunStatus.COMPLETED, run.error
    assert asked == ["Approve?"]


async def test_approval_on_turn_one_is_reset_to_draft(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("approved")))}
    run = await env.runner().start(env.repo, _builtin(env))
    assert run.status is RunStatus.PAUSED, run.error
    first = env.exec_of(run, "talk")[0]
    assert first.output["approved"] is False
    summary = design.load(env.worktree(run) / design.DESIGN_FILE)
    assert summary is not None and summary.status == "draft"


async def test_failed_turn_keeps_the_message_for_resume(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")), session_id="s-1"),
        "Use Postgres": Script(fail="engine crashed", session_id="s-bad"),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    runner.prepare_resume(run.id, message="Use Postgres", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED, run.error
    assert "engine crashed" in (run.error or "")

    env.fake.scripts["Use Postgres"] = Script(final_text="Postgres it is.", session_id="s-2")
    runner.prepare_resume(run.id)
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error
    assert len(env.fake.calls) == 3
    task, _, options = env.fake.calls[2]
    assert (task.kind, task.text) == ("prompt", "Use Postgres")
    assert options.resume_session == "s-1"  # the failed turn's session isn't kept
    person = [e for e in env.files(run).read_events() if e["type"] == "person_message"]
    assert len(person) == 1
    assert (person[0]["turn"], person[0]["by"]) == (2, "Rui")
    state = env.files(run).read_state()
    assert state.messages == {}
    assert state.conversations["talk"]["session_id"] == "s-2"


async def test_engine_without_resume_refuses_at_start(env: Env) -> None:
    env.fake = FakeEngine(resumes_sessions=False)
    with pytest.raises(RunError, match="fake can't continue a session") as raised:
        await env.runner().start(env.repo, _builtin(env))
    assert "compose brainstorming --mode interactive" in str(raised.value)
    assert env.fake.calls == []
    assert env.db.execute("SELECT COUNT(*) FROM runs").fetchone()[0] == 0  # nothing written


async def test_message_for_a_run_not_waiting_is_refused(env: Env) -> None:
    body = """
    workflow: {id: gated, name: Gated, scope: repo}
    steps:
      - {id: review, type: gate, message: "Review it"}
    """
    runner = env.runner()
    run = await runner.start(env.repo, env.workflow(body, name="gated"))
    assert run.status is RunStatus.PAUSED, run.error
    with pytest.raises(RunError, match="not waiting for a message"):
        runner.prepare_resume(run.id, message="x")


async def test_waiting_notification_names_the_message(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")))}
    run = await env.runner().start(env.repo, _builtin(env))
    assert run.status is RunStatus.PAUSED, run.error
    from compose.runner.errors import RunPaused

    runner = env.runner()
    rc = type("RC", (), {"run": views.get_run(env.db, run.id)})()
    text = runner._waiting_for(rc, RunPaused("talk", "waiting for your message"))  # type: ignore[arg-type]
    assert text == "is waiting for your message"


def test_user_workflow_with_conversation_step_is_rejected(env: Env) -> None:
    with pytest.raises(WorkflowError, match="type conversation is internal"):
        env.workflow(BODY)
    assert _builtin(env).id == "talk-test"


# ------------------------------------------------------------------ fix turns

CHECKED = """
workflow: {id: talk-check, name: Talk, scope: repo}
steps:
  - id: loop
    type: do-while
    condition: "{{ not steps.talk.output.approved or steps.check.output.problems }}"
    max_iterations: 10
    steps:
      - id: talk
        type: conversation
        command: consolidation-brainstorming
        max_fix_turns: MAX
      - {id: check, run: "true"}
"""
BAD = ["G-9 is a duplicate ID"]
FIX_TEXT = "Fix only the format of the design summary; change no item's meaning:\n- " + BAD[0]


def _stub_check(monkeypatch: pytest.MonkeyPatch, problems: dict[int, list[str]]) -> None:
    """A ``check`` step reporting ``problems[iteration]`` (none by default)."""
    shell = runner_module.LEAF_EXECUTORS["shell"]

    async def stub(rc: Any, step: Any, row: StepExec, scope: Scope) -> Outcome:
        if step.id != "check":
            return await shell(rc, step, row, scope)
        return Outcome.ok(problems=problems.get(scope.iteration or 0, []))

    monkeypatch.setitem(runner_module.LEAF_EXECUTORS, "shell", stub)


def _checked(env: Env, max_fix_turns: int = 3) -> loader.LoadedWorkflow:
    return _builtin(env, CHECKED.replace("MAX", str(max_fix_turns)))


def _conv(env: Env, run_id: str) -> dict[str, Any]:
    run = views.get_run(env.db, run_id)
    return env.files(run).read_state().conversations["talk"]


async def test_fix_turn_keeps_the_approval_and_is_logged(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stub_check(monkeypatch, {2: BAD})
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Ok."),
        FIX_TEXT: Script(edit(design.DESIGN_FILE, _summary("approved")), final_text="Fixed."),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _checked(env))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    task, _, options = env.fake.calls[2]
    assert (task.kind, task.text) == ("prompt", FIX_TEXT)
    assert options.resume_session == "fake-session"
    assert _conv(env, run.id)["approved_by"] == "Rui"
    assert _conv(env, run.id)["fixes"] == 1
    assert env.exec_of(run, "talk")[-1].output["approved"] is True
    said = [(t, f, b) for t, f, b, _ in _conversation(env, run.id) if f != "agent"]
    assert said == [(2, "person", "Rui"), (3, "compose", None)]
    assert _conversation(env, run.id)[-2][3] == FIX_TEXT


async def test_a_person_turn_resets_the_fix_count(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stub_check(monkeypatch, {2: BAD})
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, _summary("approved"))),
        FIX_TEXT: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve again": Script(edit(design.DESIGN_FILE, _summary("approved"))),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _checked(env))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.PAUSED, run.error  # the fix turn left it a draft
    conv = _conv(env, run.id)
    assert (conv["fixes"], conv["approved_by"]) == (1, "Rui")
    runner.prepare_resume(run.id, message="Approve again", by="Ana")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    conv = _conv(env, run.id)
    assert (conv["fixes"], conv["approved_by"]) == (0, "Ana")


async def test_running_out_of_fix_turns_fails_and_resume_tries_again(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stub_check(monkeypatch, {i: BAD for i in range(2, 11)})
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, _summary("approved"))),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _checked(env, max_fix_turns=1))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED
    assert "still has problems after 1 fix turn(s):\n- G-9 is a duplicate ID" in (run.error or "")
    assert [t.text for t, _, _ in env.fake.calls] == [SKILL, "Approve it", FIX_TEXT]
    assert _conv(env, run.id)["fixes"] == 0

    runner.prepare_resume(run.id)
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED
    assert [t.text for t, _, _ in env.fake.calls][3:] == [FIX_TEXT]  # a fresh allowance


# ------------------------------------------------------------- resume checks


async def test_gate_choice_for_a_run_waiting_for_a_message_is_refused(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")))}
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    with pytest.raises(RunError, match="waiting for a message, not a gate choice"):
        runner.prepare_resume(run.id, choice="approve")
    assert env.files(run).read_state().gate_choices == {}


async def test_a_refused_message_records_no_inputs(env: Env) -> None:
    body = """
    workflow: {id: gated, name: Gated, scope: repo}
    inputs: {note: {type: string, default: ""}}
    steps:
      - {id: review, type: gate, message: "Review it"}
    """
    runner = env.runner()
    run = await runner.start(env.repo, env.workflow(body, name="gated"))
    with pytest.raises(RunError, match="not waiting for a message"):
        runner.prepare_resume(run.id, {"note": "changed"}, message="x")
    assert views.get_run(env.db, run.id).inputs["note"] == ""
    assert env.files(run).read_inputs()["note"] == ""


async def test_a_message_without_by_is_from_the_git_user(env: Env) -> None:
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, _summary("draft")))}
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    runner.prepare_resume(run.id, message="Use Postgres")
    state = env.files(run).read_state()
    by = questions.answerer(env.worktree(run))
    assert by == "compose-test"
    assert list(state.messages.values()) == [{"text": "Use Postgres", "by": by}]


# ------------------------------------------------- compose's own front-matter fields

FORGED = (
    _summary("approved")
    .replace("approved_by: null", "approved_by: Mallory")
    .replace("approved_at: null", "approved_at: '2026-01-01T00:00:00+00:00'")
)


def _restored(env: Env, run_id: str) -> list[list[str]]:
    events = env.files(views.get_run(env.db, run_id)).read_events()
    return [e["keys"] for e in events if e["type"] == "design_fields_restored"]


async def test_a_person_turn_cannot_forge_the_approval(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, FORGED)),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error  # the skill's approval stands
    path = env.worktree(run) / design.DESIGN_FILE
    summary = design.load(path)
    assert summary is not None
    assert (summary.status, summary.approved_by, summary.approved_at) == ("approved", None, None)
    assert not design.is_recorded(path)
    assert _restored(env, run.id) == [["approved_by", "approved_at"]]


async def test_turn_one_cannot_forge_the_approval_or_revision(env: Env) -> None:
    forged = FORGED.replace("revision: 1", "revision: 9")
    env.fake.scripts = {SKILL: Script(edit(design.DESIGN_FILE, forged))}
    run = await env.runner().start(env.repo, _builtin(env))
    assert run.status is RunStatus.PAUSED, run.error
    summary = design.load(env.worktree(run) / design.DESIGN_FILE)
    assert summary is not None
    assert (summary.status, summary.revision, summary.approved_by) == ("draft", 1, None)
    assert _restored(env, run.id) == [["revision", "approved_by", "approved_at"]]


async def test_a_failed_turn_cannot_forge_the_approval(env: Env) -> None:
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, FORGED), fail="engine crashed"),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _builtin(env))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.FAILED, run.error
    assert not design.is_recorded(env.worktree(run) / design.DESIGN_FILE)
    assert _restored(env, run.id) == [["approved_by", "approved_at"]]


async def test_a_fix_turn_cannot_forge_the_approval(
    env: Env, monkeypatch: pytest.MonkeyPatch
) -> None:
    _stub_check(monkeypatch, {2: BAD})
    env.fake.scripts = {
        SKILL: Script(edit(design.DESIGN_FILE, _summary("draft"))),
        "Approve it": Script(edit(design.DESIGN_FILE, _summary("approved"))),
        FIX_TEXT: Script(edit(design.DESIGN_FILE, FORGED)),
    }
    runner = env.runner()
    run = await runner.start(env.repo, _checked(env))
    runner.prepare_resume(run.id, message="Approve it", by="Rui")
    run = await runner.execute(run.id)
    assert run.status is RunStatus.COMPLETED, run.error
    assert [t.text for t, _, _ in env.fake.calls][-1] == FIX_TEXT
    assert not design.is_recorded(env.worktree(run) / design.DESIGN_FILE)
    assert _restored(env, run.id) == [["approved_by", "approved_at"]]
