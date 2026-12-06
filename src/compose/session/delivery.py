"""Delivering a session's queued messages to the repo's foundation run.

A person's message is stored ``queued`` and delivered at once when no foundation run is working,
else when the run's task returns. All queued messages go together, in arrival order, as one turn: to
a brainstorming session waiting for its next message (or a failed one, rerun first), as a note to a
Fidelity Consolidation (consolidation) run waiting for answers, or as the opening of a new
brainstorming when no foundation run is active. Each delivered message records the turn it starts
(``turn_id`` ``run:turn``), which the event mapper marks it sent by. A brainstorming waiting on its
handoff card takes none: a message never decides the handoff, and when the card's Start completes
the brainstorming, Fidelity Consolidation is started first.
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException

from compose.access import audit
from compose.api import brainstorming
from compose.consolidation import branch as consolidation_branch
from compose.consolidation import compat, design
from compose.consolidation import service as consolidation
from compose.consolidation.memory import published_documents
from compose.core import store as core_store
from compose.core.home import Home
from compose.core.locks import LockHeld
from compose.core.models import Repo, Run, RunStatus
from compose.runner.errors import RunError
from compose.runner.state import RunFiles
from compose.runner.steps.conversation import has_review
from compose.session import store
from compose.session.mapper import FOUNDATION_WORKFLOWS
from compose.session.models import FoundationSession, ItemKind, SessionItem
from compose.tracking import views
from compose.workflows import loader

if TYPE_CHECKING:
    from compose.api.app import Server

log = logging.getLogger(__name__)

CONSOLIDATION = "consolidation"
DEFAULT_MODE = "mixed"  # the mode of the Fidelity Consolidation a handoff's Start starts
TRANSCRIPT_LIMIT = 40  # the person/reply items a chapter's context carries
ATTACHED = "\n\nAttached files (read them before you reply):\n"  # as the app's withAttachments


def with_attachments(text: str, attachments: list[str]) -> str:
    """The message text with its attached files listed after it, as the app sends them."""
    if not attachments:
        return text
    return text + ATTACHED + "\n".join(f"- {path}" for path in attachments)


def _title(path: Path) -> str:
    """A document's first heading, else its file name."""
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            if line.startswith("# "):
                return line[2:].strip()
    except (OSError, UnicodeDecodeError):
        pass
    return path.stem


def _published(root: Path) -> list[str]:
    return [f"- {path}: {_title(root / path)}" for path in published_documents(root)]


def _approved_summary(home: Home, repo: Repo) -> str | None:
    for base in (consolidation_branch.worktree_path(home, repo), Path(repo.path)):
        path = compat.on_disk(base, design.DESIGN_FILE)  # or under a legacy .clarity/
        if path.is_file() and design.is_approved(path):
            return design.body(path.read_text(encoding="utf-8"))
    return None


def _answered(item: SessionItem) -> str:
    answer = item.payload.get("answer") or {}
    given = [*(answer.get("values") or []), *([answer["other"]] if answer.get("other") else [])]
    asked = f"{item.by or 'Compose'} asked: {item.payload.get('prompt') or ''}"
    return f"{asked}\nAnswer: " + "; ".join(str(g) for g in given)


def chapter_context(
    db: Any,
    home: Home,
    repo: Repo,
    session: FoundationSession,
    exclude: tuple[str, ...] = (),
) -> str:
    """What a Brainstorming chapter starts from, as markdown: the starting point (a new project
    until a Fidelity Consolidation has published the foundation), the approved design summary, the
    published documents with a line each, and the session so far: the last 40 messages and
    replies in order, and every answered question card whatever its age. ``exclude``: ids of
    messages left out of the transcript (the ones this turn delivers as its opening)."""
    root = Path(repo.path)
    documents = _published(root)
    summary = _approved_summary(home, repo)
    parts = ["## Compose context"]
    if documents:
        parts.append(
            "Starting point: existing project. A Fidelity Consolidation has published its "
            "foundation."
        )
    else:
        parts.append("Starting point: new project. No foundation documents are published yet.")
    if summary:
        parts.append("### Approved design summary\n\n" + summary)
    if documents:
        parts.append("### Published documents\n\n" + "\n".join(documents))
    recent = core_store.select(
        db,
        SessionItem,
        "session_id = ? AND kind IN (?, ?)" + f" AND id NOT IN ({','.join('?' * len(exclude))})"
        if exclude
        else "session_id = ? AND kind IN (?, ?)",
        (session.id, ItemKind.MESSAGE.value, ItemKind.REPLY.value, *exclude),
        order_by=f"seq DESC LIMIT {TRANSCRIPT_LIMIT}",
    )[::-1]
    cards = core_store.select(
        db,
        SessionItem,
        "session_id = ? AND kind = ? AND json_extract(payload_json, '$.answer') IS NOT NULL",
        (session.id, ItemKind.QUESTION.value),
        order_by="seq ASC",
    )
    lines = []
    for item in sorted([*recent, *cards], key=lambda i: i.seq):
        if item.kind is ItemKind.QUESTION:
            lines.append(_answered(item))
        elif item.kind is ItemKind.MESSAGE:
            lines.append(f"{item.by or 'Person'}: {item.payload.get('text') or ''}")
        else:
            lines.append(f"Compose: {item.payload.get('text') or ''}")
    if lines:
        parts.append("### The session so far\n\n" + "\n\n".join(lines))
    return "\n\n".join(parts) + "\n"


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
    Fidelity Consolidation that nothing has followed (it must finish before a new brainstorming
    session)."""
    held = consolidation.foundation_run(db, repo)
    if held is not None:
        return held
    newest = core_store.select(
        db,
        Run,
        "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL",
        (repo.id,),
        "created_at DESC, id DESC",
    )
    if newest and newest[0].workflow_id == CONSOLIDATION and newest[0].status is RunStatus.FAILED:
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
    if run is not None and brainstorming.busy_elsewhere(server, run.id):
        await server.settle(run.id)  # a task that has just paused it may not have returned
        run = target(db, repo)
    # no await from here until a launch has registered its task (see app's claimable)
    session = store.active_session(db, repo)
    assert session is not None
    messages = queued(db, session.id)
    if not messages:
        return
    if run is None and retry:
        # a handoff's Start whose Fidelity Consolidation has not started (the brainstorming
        # session's task is still returning, or the start failed): it goes first, the messages wait
        # for it
        latest = brainstorming.latest_brainstorming(server, repo)
        if latest is not None and pending_fidelity_consolidation(db, repo, latest):
            await start_fidelity_consolidation(server, repo, latest)
            return
    if run is not None and (
        run.status in (RunStatus.CREATED, RunStatus.RUNNING)
        or brainstorming.busy_elsewhere(server, run.id)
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
        reservation = brainstorming.reserve_brainstorming(server, repo)
        try:
            session = store.active_session(server.db, repo)
            assert session is not None
            inputs = {
                "sources": "",
                "opening": text,
                "context": chapter_context(
                    server.db, server.home, repo, session, tuple(m.id for m in messages)
                ),
                "reasoning": "",
            }
            runner, created = brainstorming.create_brainstorming(
                server, repo, inputs, by, reservation
            )
        except BaseException:
            reservation.release()
            raise
        _sent(server, messages, f"{created.id}:1")
        await server.launch(runner, created.id, repo_lock=reservation)
        return
    if run.workflow_id == consolidation.BRAINSTORMING:
        if run.status is RunStatus.PAUSED and views.waiting_handoff(server.home, run):
            return  # a message never decides the handoff: they wait for the decision
        waiting = run.status is RunStatus.PAUSED and views.waiting_message(server.home, run)
        if waiting or (run.status is RunStatus.FAILED and retry):
            # a message never approves: the handoff card does (a brainstorming session from before
            # the card, with no reviewer, is still approved in its chat, by any member)
            approves = not _has_reviewer(server.home, run)
            runner, turn = brainstorming.prepare_send(server, run, text, by, approves)
            _sent(server, messages, f"{run.id}:{turn}")
            await server.launch(runner, run.id)
            return
    elif (
        run.workflow_id == CONSOLIDATION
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


def _has_reviewer(home: Home, run: Run) -> bool:
    """Whether the brainstorming session's own workflow (the one stored with it) has the
    reviewer and so the handoff card; one created before them has neither."""
    files = RunFiles(home.run_dir(run.id))
    try:
        definition = loader.parse_workflow(files.definition.read_text(), str(files.definition))
    except (OSError, loader.WorkflowError):
        return True
    return has_review(definition.steps)


async def _resume(server: Server, run: Run) -> None:
    runner = server.runner()
    runner.prepare_resume(run.id)
    await server.launch(runner, run.id)


def _sent(server: Server, messages: list[SessionItem], turn_id: str) -> None:
    for message in messages:
        store.update_payload(server.db, message, delivery="sent", turn_id=turn_id)


def _started_handoff(db: Any, repo: Repo, run: Run) -> SessionItem | None:
    """The handoff card whose Start completed ``run``, unless its Fidelity Consolidation has
    already been started."""
    session = store.active_session(db, repo, create=False)
    if session is None:
        return None
    cards = core_store.select(
        db,
        SessionItem,
        "session_id = ? AND run_id = ? AND kind = ?",
        (session.id, run.id, ItemKind.HANDOFF.value),
        order_by="seq DESC",
    )
    for card in cards:
        decision = card.payload.get("decision") or {}
        if decision.get("choice") == "start":
            return None if decision.get("fidelity_run_id") else card
    return None


def pending_fidelity_consolidation(db: Any, repo: Repo, run: Run) -> bool:
    """Whether ``run`` is a brainstorming session completed by a handoff's Start whose Fidelity
    Consolidation has not started yet."""
    return (
        run.workflow_id == consolidation.BRAINSTORMING
        and run.status is RunStatus.COMPLETED
        and _started_handoff(db, repo, run) is not None
    )


async def start_fidelity_consolidation(server: Server, repo: Repo, run: Run) -> None:
    """A brainstorming session completed by the handoff card's Start starts Fidelity Consolidation
    (a consolidation run in ``mixed`` mode, started by the person who clicked). A refusal is logged,
    audited and said in the thread, as a failure with Retry (which tries the start again)."""
    if run.workflow_id != consolidation.BRAINSTORMING or run.status is not RunStatus.COMPLETED:
        return
    card = _started_handoff(server.db, repo, run)
    if card is None:
        return
    from compose.api.app import start_consolidation_run  # the app imports this module

    decision = dict(card.payload["decision"])
    by = decision.get("by")
    actor_name = str(by or "compose")
    actor_id = str(decision.get("actor_id") or actor_name)  # who clicked (the CLI: a name)
    detail: dict[str, Any] = {"mode": DEFAULT_MODE, "after_handoff": card.id}
    try:
        runner, started = start_consolidation_run(server, repo, [], DEFAULT_MODE, by)
    except Exception as exc:
        log.warning("Fidelity Consolidation after brainstorming %s did not start: %s", run.id, exc)
        audit.record(
            server.db, actor_id=actor_id, actor_name=actor_name,
            action="start_consolidation_refused", repo_id=repo.id, run_id=run.id,
            detail={**detail, "error": str(exc)},
        )  # fmt: skip
        session = store.active_session(server.db, repo)
        if session is not None:
            error = getattr(exc, "detail", None) or str(exc)
            payload = {
                "state": "failed",
                "error": f"Fidelity Consolidation did not start: {error}",
                "retry": True,  # the retry route starts it again
                "fidelity_start": True,
            }
            store.append(server.db, session, ItemKind.RUN_STATUS, payload, run_id=run.id)
        return
    store.update_payload(server.db, card, decision={**decision, "fidelity_run_id": started.id})
    await server.launch(runner, started.id)
    audit.record(
        server.db, actor_id=actor_id, actor_name=actor_name, action="start_consolidation",
        repo_id=repo.id, run_id=started.id, detail=detail,
    )  # fmt: skip


async def after_run(server: Server, run_id: str) -> None:
    """When a foundation run's task returns: start Fidelity Consolidation after a handoff's Start,
    then deliver what was queued meanwhile. Logged, never raised."""
    try:
        run = core_store.get(server.db, Run, run_id)
        if run is None or run.parent_run_id is not None:
            return
        if run.workflow_id not in FOUNDATION_WORKFLOWS:
            return
        repo = core_store.get(server.db, Repo, run.repo_id)
        if repo is not None:
            await start_fidelity_consolidation(server, repo, run)
            await deliver(server, repo, retry=False)
    except Exception:
        log.exception("could not deliver queued messages after run %s", run_id)
