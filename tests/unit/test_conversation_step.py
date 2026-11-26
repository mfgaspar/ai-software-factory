"""The ``conversation`` step: one engine turn per person message, resuming the session."""

from __future__ import annotations

import textwrap

import pytest

from compose.clarity import design
from compose.core.models import RunStatus
from compose.engines.fake import FakeEngine, Script, edit
from compose.runner.errors import RunError
from compose.tracking import views
from compose.workflows import loader
from compose.workflows.loader import WorkflowError
from tests.unit.runner_helpers import Env, interaction

SKILL = "clarity-brainstorm"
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
        command: clarity-brainstorm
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
        (1, "agent", None, "What for?"),
        (2, "person", "Rui", "Use Postgres"),
        (2, "agent", None, "Noted: Postgres."),
    ]
    waiting = views.run_detail(env.db, env.home, run.id)["waiting"]
    assert (waiting["turn"], waiting["reply"]) == (2, "Noted: Postgres.")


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
    assert output == {"turn": 2, "approved": True, "session_id": "fake-session", "reply": "Done."}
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


async def test_engine_without_resume_refuses_before_turn_one(env: Env) -> None:
    env.fake = FakeEngine(resumes_sessions=False)
    run = await env.runner().start(env.repo, _builtin(env))
    assert run.status is RunStatus.FAILED
    assert "--mode interactive" in (run.error or "")
    assert env.fake.calls == []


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
