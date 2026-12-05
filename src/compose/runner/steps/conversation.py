"""``conversation`` steps: one engine turn per message, each resuming the last turn's session.

Turn 1 runs the step's skill. After it, each execution of the step is one turn: a fix turn
when the ``check`` step before it found problems in the design summary, else a person's
message (given on resume, queued while the run had failed, or asked on a terminal). Without
a message the run pauses. The conversation's own state (session, turn count, last reply)
lives in ``RunState.conversations[step id]``; a message waits in ``RunState.messages[key]`` until
its turn succeeds, so a failed turn reruns with the same message. A message queued in
``RunState.queued_message`` moves there when a person's turn takes it.

A message may say it can't approve (``can_approve`` False: its speaker lacks the Tech lead
role on a shared server). An approval on that turn is refused: compose puts the summary
back to draft and emits ``approval_refused``, and the step waits for the next message as
for any unapproved turn. A message without the key (CLI, local, older state) can approve.

compose owns ``revision``, ``approved_by`` and ``approved_at``: whatever a turn (any turn,
failed or not) does to them in the working file is undone after it, and so is any change to
the recorded summary while a revision is worked on.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from compose.clarity import design
from compose.core.models import StepExec
from compose.engines.base import EngineTask
from compose.runner.context import Scope
from compose.runner.errors import RunPaused
from compose.runner.steps.base import Outcome
from compose.runner.steps.engine import run_engine
from compose.runner.steps.questions import answerer
from compose.workflows.schema import ConversationStep

if TYPE_CHECKING:
    from compose.runner.runner import RunContext

CHECK_STEP = "check"
FIX_PROMPT = "Fix only the format of the design summary; change no item's meaning:\n- "


def _conversation(rc: RunContext, step: ConversationStep) -> dict[str, Any]:
    return rc.state.conversations.setdefault(
        step.id,
        {
            "session_id": None,
            "turn": 0,
            "fixes": 0,
            "approved_by": None,
            "approved_at": None,  # when the approving message was said
            "said_at": None,  # when this turn's person message was logged
            "reply": None,
            "file": None,
            "logged_turn": 0,
            "can_approve": True,  # whether this turn's person message may approve
        },
    )


def _check_problems(rc: RunContext) -> list[str]:
    """What the ``check`` step last found; none when there is no check step (yet)."""
    check = rc.results.get(CHECK_STEP) or {}
    found = (check.get("output") or {}).get("problems") or []
    return [str(p) for p in found]


async def _message(rc: RunContext, key: str, reply: str) -> dict[str, Any] | None:
    """The person's message for this turn: given on resume, else queued while the run had
    failed, else asked on a terminal."""
    message = rc.state.messages.get(key)
    if message is not None:
        return message
    if rc.state.queued_message is not None:
        message, rc.state.queued_message = rc.state.queued_message, None
        rc.state.messages[key] = message  # a failed turn reruns with it
        return message
    interaction = rc.runner.interaction
    ask = interaction.ask_message
    if not (interaction.interactive and ask is not None):
        return None
    text = await asyncio.to_thread(ask, reply)
    if text is None or not text.strip():
        return None
    message = {"text": text, "by": answerer(rc.worktree)}
    rc.state.messages[key] = message  # a failed turn reruns with it
    return message


def _log_said(
    rc: RunContext, conv: dict[str, Any], row: StepExec, turn: int, by: str | None, text: str
) -> None:
    """Log what was said on ``turn``: a ``person_message`` with who said it, or a
    ``fix_message`` (``by`` None) for compose's fix turn. Once per turn, even when the turn
    is retried."""
    if conv["logged_turn"] != turn:
        if by is None:
            rc.emit("fix_message", exec_id=row.id, turn=turn, text=text)
        else:
            rc.emit("person_message", exec_id=row.id, turn=turn, by=by, text=text)
            conv["said_at"] = datetime.now(UTC).isoformat(timespec="seconds")
        conv["logged_turn"] = turn
        rc.save_state()


def _restore(rc: RunContext, row: StepExec, kept: design.Guard) -> None:
    """Put back what the turn changed of compose's own: ``revision``, ``approved_by`` and
    ``approved_at`` of the working file, and the recorded summary during a revision."""
    keys, recorded = design.restore(rc.worktree, kept)
    if keys:
        rc.emit("design_fields_restored", exec_id=row.id, keys=keys)
    if recorded:
        rc.emit("recorded_summary_restored", exec_id=row.id, file=design.DESIGN_FILE)


async def execute(rc: RunContext, step: ConversationStep, row: StepExec, scope: Scope) -> Outcome:
    key = scope.key(step.id)
    conv = _conversation(rc, step)
    turn = conv["turn"] + 1
    first = conv["turn"] == 0
    fixing = False
    transcript_message: str | None = None
    can_approve = True  # turn 1 and fix turns have no say of their own
    if first:
        settings = rc.engine_settings(step, scope)
        if not rc.runner.engines.get(settings.engine).resumes_sessions:
            # the failed run holds the foundation lock: interactive mode needs it gone
            return Outcome.failed(
                f"{settings.engine} can't continue a session; abort it with"
                f" compose abort {rc.shared.root_run_id}, then use compose brainstorm"
                " --mode interactive"
            )
        path = design.prepare(rc.worktree)
        conv["file"] = str(path.relative_to(rc.worktree))
        args = (rc.render_text(step.input.args, scope).strip() or None) if step.input.args else None
        task = EngineTask.skill(step.command, args)
        by = rc.run.started_by or answerer(rc.worktree)
        opening = str(rc.run.inputs.get("opening") or "").strip()
        if opening:
            _log_said(rc, conv, row, turn, by, opening)
    else:
        problems = _check_problems(rc)
        if problems:
            listed = "\n- ".join(problems)
            if conv["fixes"] >= step.max_fix_turns:
                fixes, conv["fixes"] = conv["fixes"], 0  # a resume gets a fresh allowance
                # the failed run's commit must not carry an approval compose never recorded
                design.set_draft(rc.worktree / (conv["file"] or design.working_path(rc.worktree)))
                return Outcome.failed(
                    f"the design summary still has problems after {fixes} fix turn(s):\n- {listed}"
                )
            text, fixing = FIX_PROMPT + listed, True
            can_approve = bool(conv.get("can_approve", True))  # the last person's say
            _log_said(rc, conv, row, turn, None, text)
        else:
            message = await _message(rc, key, conv["reply"] or "")
            if message is None:
                rc.emit(
                    "message_waiting",
                    exec_id=row.id,
                    step_id=step.id,
                    key=key,
                    turn=conv["turn"],
                    reply=conv["reply"] or "",
                )
                raise RunPaused(step.id, "waiting for your message")
            text, by = message["text"], message["by"]
            transcript_message = text
            can_approve = bool(message.get("can_approve", True))
            conv["can_approve"] = can_approve
            _log_said(rc, conv, row, turn, by, text)
            transcript = conv.get("restore_transcript")
            if transcript:
                text = (
                    "Continue this brainstorm using the saved conversation transcript as "
                    f"context:\n{transcript}\n\nNew message from {by}:\n{text}"
                )
        rc.save_state()
        task = EngineTask.prompt(text)

    path = rc.worktree / (conv["file"] or design.working_path(rc.worktree))
    kept = design.guard(rc.worktree, path)
    try:
        result = await run_engine(
            rc,
            task,
            step,
            step.limits,
            row,
            step_exec_id=row.id,
            scope=scope,
            resume_session=conv["session_id"],
        )
    finally:  # a failed or stopped turn too: its commit must not carry what compose owns
        _restore(rc, row, kept)
    if not result.ok:
        # the message stays for the rerun, and so does the last good session
        return Outcome.failed(result.error or "failed", session_id=result.session_id)

    rc.state.messages.pop(key, None)
    if conv.get("sessionless_transcript") and conv.get("restore_transcript"):
        transcript = str(conv["restore_transcript"])
        if transcript_message:
            transcript += f"\nPerson: {transcript_message}"
        if reply := result.final_text:
            transcript += f"\nAssistant: {reply}"
        conv["restore_transcript"] = transcript
        conv["session_id"] = None
    else:
        conv["session_id"] = result.session_id or conv["session_id"]
        conv.pop("restore_transcript", None)
        conv.pop("sessionless_transcript", None)
    conv["turn"] = turn
    reply = result.final_text or ""
    conv["reply"] = reply
    rc.emit("agent_reply", exec_id=row.id, turn=turn, text=reply)

    approved = design.is_approved(path)
    if approved and not first and not can_approve:
        design.set_draft(path)
        approved = False
        refused_by = None if fixing else by  # on a fix turn compose spoke, not a person
        rc.emit("approval_refused", exec_id=row.id, turn=turn, by=refused_by, needs="tech_lead")
    if first:
        if approved:  # turn 1 can't be approved: no person has spoken yet
            design.set_draft(path)
            approved = False
    elif fixing:
        conv["fixes"] += 1  # the person's approval (approved_by) stands
    else:
        conv["fixes"] = 0
        conv["approved_by"] = by if approved else None
        conv["approved_at"] = conv.get("said_at") if approved else None
    return Outcome.ok(turn=turn, approved=approved, session_id=conv["session_id"], reply=reply)
