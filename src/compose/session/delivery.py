"""Delivering a session's queued messages to the repo's foundation run.

A person's message is stored ``queued`` and delivered at once when no foundation run is
working, else when the run's task returns. All queued messages go together, in arrival
order, as one turn: to a brainstorm waiting for its next message (or a failed one, rerun
first), as a note to a Fidelity Review (clarity) run waiting for answers, or as the opening
of a new brainstorm when no foundation run is active. Each delivered message records the
turn it starts (``turn_id`` ``run:turn``), which the event mapper marks it sent by.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException

from compose.api import brainstorms
from compose.clarity import service as clarity
from compose.core import store as core_store
from compose.core.locks import LockHeld
from compose.core.models import Repo, Run, RunStatus
from compose.runner.errors import RunError
from compose.runner.state import RunFiles
from compose.session import store
from compose.session.mapper import FOUNDATION_WORKFLOWS
from compose.session.models import ItemKind, SessionItem
from compose.tracking import views

if TYPE_CHECKING:
    from compose.api.app import Server

log = logging.getLogger(__name__)

CLARITY = "clarity"
ATTACHED = "\n\nAttached files (read them before you reply):\n"  # as the app's withAttachments


def with_attachments(text: str, attachments: list[str]) -> str:
    """The message text with its attached files listed after it, as the app sends them."""
    if not attachments:
        return text
    return text + ATTACHED + "\n".join(f"- {path}" for path in attachments)


def queued(db: Any, session_id: str) -> list[SessionItem]:
    """The session's queued messages, in arrival order."""
    return core_store.select(
        db,
        SessionItem,
        "session_id = ? AND kind = ? AND json_extract(payload_json, '$.delivery') = 'queued'",
        (session_id, ItemKind.MESSAGE.value),
        order_by="seq ASC",
    )


def turn_text(messages: list[SessionItem]) -> str:
    """One turn's text: each message (with its attachments), prefixed with its sender when
    more than one person speaks, joined by blank lines."""
    senders = {m.by for m in messages}
    parts = []
    for m in messages:
        attached = m.payload.get("attachments") or []
        text = with_attachments(str(m.payload.get("text") or ""), attached)
        parts.append(f"{m.by}: {text}" if len(senders) > 1 else text)
    return "\n\n".join(parts)


def _speaker(messages: list[SessionItem]) -> str | None:
    """Who says the turn: the senders, in order of their first message."""
    names = list(dict.fromkeys(m.by for m in messages if m.by))
    return ", ".join(names) or None


def target(db: Any, repo: Repo) -> Run | None:
    """The foundation run messages go to: the one holding the foundation lock, else a failed
    Fidelity Review that nothing has followed (it must finish before a new brainstorm)."""
    held = clarity.foundation_run(db, repo)
    if held is not None:
        return held
    newest = core_store.select(
        db,
        Run,
        "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL",
        (repo.id,),
        "created_at DESC, id DESC",
    )
    if newest and newest[0].workflow_id == CLARITY and newest[0].status is RunStatus.FAILED:
        return newest[0]
    return None


async def deliver(server: Server, repo: Repo, *, retry: bool = True) -> None:
    """Deliver the active session's queued messages, if the target run can take them now;
    else they stay queued. ``retry``: a failed run, or one paused for something other than
    a message, is resumed (its messages stay queued for when it next waits); the delivery
    after a run's task returns passes False, so a run that keeps failing is not rerun
    forever. Never raises for a run that can't take them."""
    db = server.db
    run = target(db, repo)
    if run is not None and brainstorms.busy_elsewhere(server, run.id):
        await server.settle(run.id)  # a task that has just paused it may not have returned
        run = target(db, repo)
    # no await from here until a launch has registered its task (see app's claimable)
    session = store.active_session(db, repo)
    assert session is not None
    messages = queued(db, session.id)
    if not messages:
        return
    if run is not None and (
        run.status in (RunStatus.CREATED, RunStatus.RUNNING)
        or brainstorms.busy_elsewhere(server, run.id)
    ):
        return
    try:
        await _deliver_to(server, repo, run, messages, retry=retry)
    except (HTTPException, RunError, LockHeld) as exc:
        detail = exc.detail if isinstance(exc, HTTPException) else str(exc)
        log.warning("queued messages for %s stay queued: %s", repo.name, detail)


async def _deliver_to(
    server: Server, repo: Repo, run: Run | None, messages: list[SessionItem], *, retry: bool
) -> None:
    text, by = turn_text(messages), _speaker(messages)
    if run is None:
        reservation = brainstorms.reserve_brainstorm(server, repo)
        try:
            inputs = {"sources": "", "opening": text, "reasoning": "", "then_clarity": False}
            runner, created = brainstorms.create_brainstorm(server, repo, inputs, by, reservation)
        except BaseException:
            reservation.release()
            raise
        _sent(server, messages, f"{created.id}:1")
        await server.launch(runner, created.id, repo_lock=reservation)
        return
    if run.workflow_id == clarity.BRAINSTORM:
        waiting = run.status is RunStatus.PAUSED and views.waiting_message(server.home, run)
        if waiting or (run.status is RunStatus.FAILED and retry):
            # a message never approves: the handoff card does
            runner, turn = brainstorms.prepare_send(server, run, text, by, False)
            _sent(server, messages, f"{run.id}:{turn}")
            await server.launch(runner, run.id)
            return
    elif (
        run.workflow_id == CLARITY
        and run.status is RunStatus.PAUSED
        and views.waiting_questions(server.home, run) is not None
    ):
        # a note for its open questions: it answers none of them
        runner = server.runner()
        state = RunFiles(server.home.run_dir(run.id)).read_state()
        runner.prepare_resume(run.id, message=text, by=by)
        _sent(server, messages, f"{run.id}:{len(state.notes) + 1}")
        await server.launch(runner, run.id)
        return
    if retry and run.status in (RunStatus.PAUSED, RunStatus.FAILED):
        await _resume(server, run)  # the messages wait for its next pause


async def _resume(server: Server, run: Run) -> None:
    runner = server.runner()
    runner.prepare_resume(run.id)
    await server.launch(runner, run.id)


def _sent(server: Server, messages: list[SessionItem], turn_id: str) -> None:
    for message in messages:
        store.update_payload(server.db, message, delivery="sent", turn_id=turn_id)


async def after_run(server: Server, run_id: str) -> None:
    """When a foundation run's task returns: deliver what was queued meanwhile. Logged,
    never raised."""
    try:
        run = core_store.get(server.db, Run, run_id)
        if run is None or run.parent_run_id is not None:
            return
        if run.workflow_id not in FOUNDATION_WORKFLOWS:
            return
        repo = core_store.get(server.db, Repo, run.repo_id)
        if repo is not None:
            await deliver(server, repo, retry=False)
    except Exception:
        log.exception("could not deliver queued messages after run %s", run_id)
