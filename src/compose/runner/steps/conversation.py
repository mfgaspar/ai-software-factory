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

The handoff. A turn whose reply ends with a ``compose-handoff`` block sets
``handoff_requested`` in its output (the workflow's ``review`` step runs on it) and starts a
handoff round (``conversation["handoff"]``). The step's next execution reads the review: a
question (or anything but ``REVIEW: READY``) goes into the thread (``review_reply``) and the
conversation waits for the person's message, which is told what the reviewer asked; READY,
once ``check`` finds no problems (else a fix turn first), pauses the run for the handoff
decision (``handoff_waiting``, with the recap and the reviewer's fixes). The decision comes on
resume (``Runner.prepare_resume(handoff=)``): ``start`` sets the summary approved by the
person who clicked, and ``check`` records it; ``keep_talking`` waits for the next message.
While a round is open no engine turn can approve the summary: only Start does.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from compose.consolidation import compat, design
from compose.core.models import StepExec
from compose.engines.base import EngineTask
from compose.runner.context import Scope
from compose.runner.errors import RunPaused
from compose.runner.steps.base import Outcome
from compose.runner.steps.engine import run_engine
from compose.runner.steps.questions import answerer
from compose.session.blocks import HandoffBlock, QuestionBlock, parse_reply
from compose.workflows.schema import ConversationStep

if TYPE_CHECKING:
    from compose.runner.runner import RunContext

CHECK_STEP = "check"
REVIEW_STEP = "review"  # the brainstorming workflow's reviewer, run on a handoff request
READY = "REVIEW: READY"
FIX_PROMPT = "Fix only the format of the design summary; change no item's meaning:\n- "
HANDOFF_CHOICES = ("start", "keep_talking")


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


def reviewing(conv: dict[str, Any]) -> bool:
    """Whether a handoff round is open: proposed, and not yet started or set aside."""
    return (conv.get("handoff") or {}).get("state") == "reviewing"


def review_verdict(text: str) -> tuple[bool, list[str]]:
    """Whether the reviewer's reply says ``REVIEW: READY`` (and asks nothing), and the fixes
    it lists after that line."""
    _, block, _ = parse_reply(text)
    if isinstance(block, QuestionBlock):
        return False, []
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.strip() == READY:
            bullets = (raw.strip() for raw in lines[i + 1 :])
            return True, [b[2:].strip() for b in bullets if b[:2] in ("- ", "* ") and b[2:].strip()]
    return False, []


def _review_text(rc: RunContext) -> str:
    """What the latest review said (the open round's: the round starts it). Read from the
    completed steps, as a resumed run doesn't replay the steps inside a completed ``if``."""
    for done in reversed(rc.state.completed.values()):
        if done.step_id == REVIEW_STEP:
            return str((done.result.get("output") or {}).get("text") or "")
    return ""


def review_ready(rc: RunContext) -> bool:
    """A handoff round is open and its review said READY: ``check`` checks the summary."""
    conv = rc.state.conversations.get("talk") or {}
    return reviewing(conv) and review_verdict(_review_text(rc))[0]


def _check_problems(rc: RunContext) -> list[str]:
    """What the ``check`` step last found; none when there is no check step (yet)."""
    check = rc.results.get(CHECK_STEP) or {}
    found = (check.get("output") or {}).get("problems") or []
    return [str(p) for p in found]


async def _message(rc: RunContext, key: str, reply: str) -> dict[str, Any] | None:
    """The person's message for this turn: given on resume, else queued while the run had
    failed, else asked on a terminal."""
    message = rc.state.messages.get(key)
    if message is not None and "handoff" in message:
        rc.state.messages.pop(key)  # a decision for a handoff no longer waiting
        message = None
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


def _transcript(rc: RunContext) -> str:
    """This run's conversation so far, for the reviewer."""
    from compose.tracking import views  # tracking reads the runner's files

    lines = []
    for said in views.conversation(rc.runner.home, rc.run):
        if said["from"] == "person":
            lines.append(f"{said.get('by') or 'Person'}: {said.get('text') or ''}")
        elif said["from"] == "agent":
            lines.append(f"Compose: {said.get('text') or ''}")
    return "\n\n".join(lines)


def _recap(rc: RunContext, path: Path) -> tuple[str, int]:
    """The handoff card's recap: the summary without its front matter, and the revision
    its approval will record."""
    try:
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        text = ""
    previous = (
        design.load(rc.worktree / design.DESIGN_FILE)
        if path == rc.worktree / design.NEXT_FILE
        else None
    )
    return design.body(text), previous.revision + 1 if previous is not None else 1


def has_review(steps: list[Any]) -> bool:
    """Whether a workflow's steps hold the reviewer (a brainstorming created before it had none)."""
    for step in steps:
        if step.id == REVIEW_STEP:
            return True
        if any(has_review(children) for _, children in step.children()):
            return True
    return False


def restore_review(rc: RunContext, row: StepExec) -> None:
    """Put back what the review did to compose's own data in an open handoff round: the
    working file's ``revision``, ``approved_by`` and ``approved_at``, and the recorded
    summary during a revision, as they were when the round opened. ``check`` calls it."""
    conv = rc.state.conversations.get("talk") or {}
    kept = (conv.get("handoff") or {}).get("guard")
    if reviewing(conv) and kept:
        _restore(rc, row, design.Guard.from_state(kept))


async def _ask_handoff(rc: RunContext, recap: str, fixes: list[str]) -> dict[str, Any] | None:
    """The handoff decision asked on a terminal, or None (no terminal, or left for later)."""
    interaction = rc.runner.interaction
    ask = interaction.ask_handoff
    if not (interaction.interactive and ask is not None):
        return None
    choice = await asyncio.to_thread(ask, recap, fixes)
    if choice not in HANDOFF_CHOICES:
        return None
    at = datetime.now(UTC).isoformat(timespec="seconds")
    return {"handoff": choice, "by": answerer(rc.worktree), "at": at}


async def _after_review(
    rc: RunContext, step: ConversationStep, row: StepExec, key: str, conv: dict[str, Any]
) -> Outcome | None:
    """The open handoff round, once its review is in and ``check`` found nothing to fix.
    Returns the outcome of a Start, None to go on to the person's next message, or pauses
    for the decision (asked at once on a terminal)."""
    handoff = conv["handoff"]
    text = _review_text(rc)
    ready, fixes = review_verdict(text)
    if not ready:  # a question only the person can settle: back to the conversation
        _, block, _ = parse_reply(text)
        conv["handoff"] = None
        conv["review_question"] = block.prompt if isinstance(block, QuestionBlock) else None
        if text.strip():
            rc.emit("review_reply", exec_id=row.id, round=handoff["round"], text=text)
        rc.save_state()
        return None
    path = rc.worktree / (conv["file"] or design.working_path(rc.worktree))
    decision = rc.state.messages.get(key)
    if decision is None or decision.get("handoff") not in HANDOFF_CHOICES:
        recap, revision = _recap(rc, path)
        rc.emit(
            "handoff_waiting",
            exec_id=row.id,
            step_id=step.id,
            key=key,
            round=handoff["round"],
            recap_markdown=recap,
            summary_revision=revision,
            fixes=fixes,
        )
        decision = await _ask_handoff(rc, recap, fixes)
        if decision is None:
            raise RunPaused(step.id, "waiting for the handoff decision")
    rc.state.messages.pop(key, None)
    choice, by = decision["handoff"], decision.get("by")
    rc.emit(
        "handoff_decided",
        exec_id=row.id,
        round=handoff["round"],
        choice=choice,
        by=by,
        at=decision.get("at"),
        actor_id=decision.get("actor_id"),
    )
    if choice == "keep_talking":
        conv["handoff"] = None
        rc.save_state()
        return None
    design.set_approved(path)  # the click is the approval; check records who and when
    conv["handoff"] = {**handoff, "state": "started"}
    conv["approved_by"] = by
    conv["approved_at"] = decision.get("at")
    rc.save_state()
    return Outcome.ok(
        turn=conv["turn"],
        approved=True,
        handoff_requested=False,
        session_id=conv["session_id"],
        reply=conv["reply"] or "",
        file=conv["file"],
    )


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
                f" compose abort {rc.shared.root_run_id}, then use compose brainstorming"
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
            # the last person's say; a Start on the handoff card is the approval, whoever
            # spoke last, so a fix turn after it must not take the approval back
            can_approve = bool(conv.get("can_approve", True)) or (
                (conv.get("handoff") or {}).get("state") == "started"
            )
            _log_said(rc, conv, row, turn, None, text)
        else:
            if reviewing(conv):
                started = await _after_review(rc, step, row, key, conv)
                if started is not None:
                    return started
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
            asked = conv.pop("review_question", None)
            if asked:
                text = f"Before the handoff, the design reviewer asked: {asked}\n{by}: {text}"
            transcript = conv.get("restore_transcript")
            if transcript:
                text = (
                    "Continue this brainstorming using the saved conversation transcript as "
                    f"context:\n{transcript}\n\nNew message from {by}:\n{text}"
                )
        if conv.get(compat.LEGACY_FILE_FLAG):  # a session from before .clarity/ was renamed
            text = f"{compat.RENAMED_NOTE.format(file=conv['file'])}\n\n{text}"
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
    conv.pop(compat.LEGACY_FILE_FLAG, None)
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

    handoff_requested = (
        not fixing
        and isinstance(parse_reply(reply)[1], HandoffBlock)
        and has_review(rc.definition.steps)
    )
    if handoff_requested:  # the review runs next; only the card's Start approves
        rounds = int(conv.get("handoffs") or 0) + 1
        conv["handoffs"] = rounds
        conv["handoff"] = {
            "state": "reviewing",
            "round": rounds,
            # what the review may not change, as it is now (put back before check)
            "guard": design.guard(rc.worktree, path).to_state(),
        }
    approved = design.is_approved(path)
    if approved and reviewing(conv):
        design.set_draft(path)
        approved = False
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
    return Outcome.ok(
        turn=turn,
        approved=approved,
        session_id=conv["session_id"],
        reply=reply,
        file=conv["file"],
        handoff_requested=handoff_requested,
        conversation=_transcript(rc) if handoff_requested else "",
    )
