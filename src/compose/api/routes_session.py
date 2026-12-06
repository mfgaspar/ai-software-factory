"""A repo's foundation session thread: pages, past sessions and a live stream; messages
(queued while Compose is busy), Stop, New session and Restore; question cards and the
handoff card."""

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from typing import Annotated, Any, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from compose.access import audit
from compose.access.principal import Action, Principal, require
from compose.api import brainstorming
from compose.api.deps import P, S, speaker
from compose.consolidation import design
from compose.consolidation import service as consolidation
from compose.core import store
from compose.core.db import Database, utcnow
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.repos import registry
from compose.runner.errors import InputError, RunError
from compose.session import delivery
from compose.session import store as sessions
from compose.session.mapper import FOUNDATION_WORKFLOWS
from compose.session.models import FoundationSession, ItemKind, SessionItem, SessionStatus
from compose.session.state import compute_state
from compose.tracking import views
from compose.workitems import service as work_items

router = APIRouter(prefix="/repos/{repo}", tags=["session"])
PAGE = 200
POLL_SECONDS = 0.25
HEARTBEAT_SECONDS = 15.0
WINDOW = 1000  # items a stream keeps watching for in-place updates


def item_json(item: SessionItem) -> dict[str, Any]:
    return {
        "id": item.id,
        "seq": item.seq,
        "chapter": item.chapter,
        "kind": item.kind.value,
        "at": item.at.isoformat(),
        "by": item.by,
        "run_id": item.run_id,
        "payload": item.payload,
    }


def _session_json(session: FoundationSession) -> dict[str, Any]:
    return {
        "id": session.id,
        "status": session.status.value,
        "version": session.version,
        "created_at": session.created_at.isoformat(),
        "created_by": session.created_by,
    }


def _max_seq(db: Database, session_id: str) -> int:
    row = db.execute(
        "SELECT COALESCE(MAX(seq), 0) FROM session_items WHERE session_id = ?", (session_id,)
    ).fetchone()
    return int(row[0])


def _page(
    server: S, repo: Repo, session: FoundationSession, before_seq: int | None
) -> dict[str, Any]:
    db = server.db
    before = before_seq if before_seq is not None else _max_seq(db, session.id) + 1
    found = sessions.items(db, session.id, before_seq=before, limit=PAGE)
    has_more = bool(found) and found[0].seq > 1
    return {
        "session": _session_json(session),
        "items": [item_json(i) for i in found],
        "has_more": has_more,
        "state": compute_state(db, server.home, repo, session),
    }


def _repo(server: S, p: P, name: str) -> Repo:
    found = registry.get_repo(server.db, name)
    require(server.db, p, Action.VIEW, found)
    return found


@router.get("/session")
def get_session(
    server: S, p: P, repo: str, before_seq: Annotated[int | None, Query(ge=1)] = None
) -> dict[str, Any]:
    """The active session (created on first read): its newest items, or the page before
    ``before_seq``, and the header state."""
    found = _repo(server, p, repo)
    session = sessions.active_session(server.db, found, by=p.name)
    assert session is not None
    return _page(server, found, session, before_seq)


@router.get("/sessions")
def list_sessions(server: S, p: P, repo: str) -> list[dict[str, Any]]:
    found = _repo(server, p, repo)
    out: list[dict[str, Any]] = []
    for session in store.select(
        server.db,
        FoundationSession,
        "repo_id = ?",
        (found.id,),
        order_by="created_at DESC, id DESC",
    ):
        count = _max_seq(server.db, session.id)
        first = server.db.execute(
            "SELECT payload_json FROM session_items WHERE session_id = ? AND kind = ? "
            "ORDER BY seq LIMIT 1",
            (session.id, ItemKind.MESSAGE.value),
        ).fetchone()
        out.append(
            {
                "id": session.id,
                "status": session.status.value,
                "created_at": session.created_at.isoformat(),
                "archived_at": session.archived_at.isoformat() if session.archived_at else None,
                "items": count,
                "first_message": json.loads(first[0]).get("text") if first else None,
            }
        )
    return out


@router.get("/sessions/{session_id}")
def get_past_session(
    server: S,
    p: P,
    repo: str,
    session_id: str,
    before_seq: Annotated[int | None, Query(ge=1)] = None,
) -> dict[str, Any]:
    found = _repo(server, p, repo)
    session = store.get(server.db, FoundationSession, session_id)
    if session is None or session.repo_id != found.id:
        raise HTTPException(404, f"session {session_id!r} not found")
    return _page(server, found, session, before_seq)


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _read(
    db: Database,
    home: Home,
    repo: Repo,
    session_id: str,
    seen: dict[int, str],
    known: tuple[int, int | None] | None,
) -> tuple[list[tuple[str, dict[str, Any]]], dict[str, Any], int]:
    """One short read: the session's version, then the changes to the newest ``WINDOW`` items
    against ``seen`` (their payloads as last sent), then the header state. ``known`` is set on
    the first read: the client's ``after_seq`` and ``version``; items it already has are only
    sent again, as updated, when its version is behind."""
    session = store.get(db, FoundationSession, session_id)
    if session is None:
        return [], {}, -2
    out: list[tuple[str, dict[str, Any]]] = []
    floor = max(_max_seq(db, session_id) - WINDOW, 0)
    for item in sessions.items(db, session_id, after_seq=floor, limit=WINDOW):
        snapshot = json.dumps(item.payload, sort_keys=True, default=str)
        if known is not None:
            after_seq, version = known
            if item.seq > after_seq:
                out.append(("item_added", item_json(item)))
            elif version is not None and version != session.version:
                out.append(("item_updated", item_json(item)))
        elif item.seq not in seen:
            out.append(("item_added", item_json(item)))
        elif seen[item.seq] != snapshot:
            out.append(("item_updated", item_json(item)))
        seen[item.seq] = snapshot
    return out, dict(compute_state(db, home, repo, session)), session.version


async def stream(
    db: Database,
    home: Home,
    repo: Repo,
    session_id: str,
    after_seq: int = 0,
    version: int | None = None,
    *,
    poll: float = POLL_SECONDS,
    disconnected: Callable[[], Awaitable[bool]] | None = None,
) -> AsyncIterator[str]:
    """Server-Sent Events ``item_added``, ``item_updated`` and ``state_changed``. Items past
    ``after_seq`` are sent as added; if the client's ``version`` is behind the session's, the
    items it already has are sent again as updated. Stops when the client disconnects, and
    when the session is no longer the repo's active one (New session or Restore archived it):
    the client reconnects and is given the new active session. Each poll is one short read;
    nothing is held open while sleeping."""
    seen: dict[int, str] = {}
    known: tuple[int, int | None] | None = (after_seq, version)
    last_state: dict[str, Any] | None = None
    last_version = -1
    idle = 0.0
    while True:
        if disconnected is not None and await disconnected():
            return
        current = await asyncio.to_thread(_peek_version, db, session_id)
        if current < 0:  # archived or gone: this stream has nothing more to say
            return
        if current != last_version:
            changes, state, last_version = await asyncio.to_thread(
                _read, db, home, repo, session_id, seen, known
            )
            known = None
            for event, data in changes:
                yield _sse(event, data)
            if state != last_state:
                last_state = state
                yield _sse("state_changed", {"state": state})
            idle = 0.0
        else:
            idle += poll
            if idle >= HEARTBEAT_SECONDS:
                idle = 0.0
                yield ": keep-alive\n\n"
        await asyncio.sleep(poll)


def _peek_version(db: Database, session_id: str) -> int:
    """The session's version; -2 when it is missing or no longer active."""
    row = db.execute(
        "SELECT version, status FROM foundation_sessions WHERE id = ?", (session_id,)
    ).fetchone()
    if row is None or row[1] != SessionStatus.ACTIVE.value:
        return -2
    return int(row[0])


@router.get("/session/stream")
def stream_session(
    server: S,
    p: P,
    request: Request,
    repo: str,
    after_seq: Annotated[int, Query(ge=0)] = 0,
    version: Annotated[int | None, Query(ge=0)] = None,
) -> StreamingResponse:
    """Live changes to the active session: ``item_added``, ``item_updated``,
    ``state_changed``. Ends when the client disconnects, or when the session is archived (by
    New session or Restore): reconnect to follow the new active session."""
    found = _repo(server, p, repo)
    session = sessions.active_session(server.db, found, by=p.name)
    assert session is not None
    return StreamingResponse(
        stream(
            server.db,
            server.home,
            found,
            session.id,
            after_seq,
            version,
            disconnected=request.is_disconnected,
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ------------------------------------------------------------------ writes

FOUNDATION_BUSY = "A foundation run is active for this repo; stop it or let it finish first"


class SessionMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(
        default="", description="What the person says (may be empty when files are attached)."
    )
    attachments: list[str] = Field(
        default_factory=list, description="Paths of files the reply should read first."
    )

    @model_validator(mode="after")
    def says_something(self) -> "SessionMessage":
        if not self.text.strip() and not self.attachments:
            raise ValueError("text must not be blank without attachments")
        return self


def _member(server: S, p: Principal, name: str) -> Repo:
    found = registry.get_repo(server.db, name)
    require(server.db, p, Action.WORK, found)
    return found


def _done(
    server: S,
    p: Principal,
    action: str,
    repo: Repo,
    run_id: str | None = None,
    **detail: Any,
) -> None:
    """The audit row for a change made through the session (as the app's other routes)."""
    item = work_items.for_run(server.db, run_id) if run_id is not None else None
    audit.record(
        server.db,
        actor_id=p.id,
        actor_name=p.name,
        action=action,
        repo_id=repo.id,
        work_item_id=item.id if item is not None else None,
        run_id=run_id,
        detail=detail,
    )


def _sender(p: Principal) -> str:
    return speaker(p, None) or p.name


def _active(server: S, repo: Repo, by: str) -> FoundationSession:
    session = sessions.active_session(server.db, repo, by=by)
    assert session is not None
    return session


def _queued_message(server: S, repo: Repo, by: str, item_id: str) -> SessionItem:
    """A message of the active session (404 otherwise) that is still queued (409)."""
    item = store.get(server.db, SessionItem, item_id)
    session = _active(server, repo, by)
    if item is None or item.session_id != session.id or item.kind is not ItemKind.MESSAGE:
        raise HTTPException(404, f"message {item_id!r} not found")
    if item.payload.get("delivery") != "queued":
        raise HTTPException(409, "The message is no longer queued")
    return item


def _fresh(server: S, item: SessionItem) -> dict[str, Any]:
    current = store.get(server.db, SessionItem, item.id)
    return {"item": item_json(current or item)}


def _refuse_while_active(server: S, repo: Repo) -> None:
    if consolidation.active_run(server.db, repo) is not None:
        raise HTTPException(409, FOUNDATION_BUSY)


async def _say(server: S, p: Principal, repo: Repo, text: str, attachments: list[str]) -> Any:
    """Add the person's message to the thread and deliver it (or queue it while busy)."""
    by = _sender(p)
    session = _active(server, repo, by)
    payload = {
        "text": text,
        "attachments": attachments,
        "delivery": "queued",
        "actor_id": p.id,  # who may cancel it (names are not unique)
    }
    item = sessions.append(server.db, session, ItemKind.MESSAGE, payload, by=by)
    _done(server, p, "session_message", repo, item_id=item.id)
    await delivery.deliver(server, repo)
    return item


@router.post("/session/messages", status_code=202)
async def post_message(server: S, p: P, repo: str, body: SessionMessage) -> dict[str, Any]:
    """Add a person's message. Delivered at once when no foundation run is working (a new
    brainstorming, the brainstorming session's next turn, or a note to a paused Fidelity
    Consolidation); else ``queued`` and delivered with any others when the run is free. Member."""
    found = _member(server, p, repo)
    item = await _say(server, p, found, body.text, body.attachments)
    return _fresh(server, item)


@router.delete("/session/messages/{item_id}")
def cancel_message(server: S, p: P, repo: str, item_id: str) -> dict[str, Any]:
    """Take a queued message out of the queue (``delivery: cancelled``). Only its sender,
    only while it is queued (409 after)."""
    found = _member(server, p, repo)
    by = _sender(p)
    item = _queued_message(server, found, by, item_id)
    sender = item.payload.get("actor_id")
    if (sender != p.id) if sender is not None else (item.by != by):
        raise HTTPException(403, "Only the person who sent a message can cancel it")
    updated = sessions.update_payload(server.db, item, delivery="cancelled")
    _done(server, p, "session_message_cancel", found, item_id=item.id)
    return {"item": item_json(updated)}


@router.post("/session/messages/{item_id}/send", status_code=202)
async def send_now(server: S, p: P, repo: str, item_id: str) -> dict[str, Any]:
    """Send now: deliver the queued messages (this one with them), continuing a stopped or
    failed run. They stay queued while a run is still working. Member."""
    found = _member(server, p, repo)
    item = _queued_message(server, found, _sender(p), item_id)
    _done(server, p, "session_send_now", found, item_id=item.id)
    await delivery.deliver(server, found)
    return _fresh(server, item)


@router.post("/session/stop")
def stop(server: S, p: P, repo: str) -> dict[str, Any]:
    """Stop the working foundation run without discarding it: the engine turn in progress
    is interrupted and the run fails, resumable (the next message or Retry continues it);
    between steps it pauses instead. Queued messages stay queued. 409 when nothing is
    working. Member."""
    found = _member(server, p, repo)
    by = _sender(p)
    run = consolidation.active_run(server.db, found)
    if run is None or run.status not in (RunStatus.CREATED, RunStatus.RUNNING):
        raise HTTPException(409, "No foundation run is working")
    runner = server.runner()
    try:
        if run.status is RunStatus.RUNNING:
            runner.request_stop(run.id, by)
        else:
            runner.request_pause(run.id, by)
    except RunError as exc:  # it has just stopped on its own
        raise HTTPException(409, str(exc)) from exc
    _done(server, p, "session_stop", found, run.id)
    return views.run_brief(server.db, views.get_run(server.db, run.id), server.home)


FIDELITY_BUSY = "Fidelity Consolidation is in progress; let it finish first"
FOUNDATION_WORKING = "Compose is working; stop it or let it finish first"


async def _end_brainstorming(server: S, repo: Repo) -> str | None:
    """Make way for New session or Restore: a brainstorming session that is not working (waiting for
    a message or its handoff decision, stopped or failed) is aborted and its unapproved working
    summary archived and removed, so the next session starts clean. 409 while a foundation run is
    working or a Fidelity Consolidation is in progress. The aborted run's id, if any."""
    run = consolidation.foundation_run(server.db, repo)
    if run is not None and brainstorming.busy_elsewhere(server, run.id):
        await server.settle(run.id)  # a task that has just paused it may not have returned
        run = consolidation.foundation_run(server.db, repo)
    # no await from here on: nothing can start a run in between
    if run is None:
        return None
    if run.status in (RunStatus.CREATED, RunStatus.RUNNING) or brainstorming.busy_elsewhere(
        server, run.id
    ):
        raise HTTPException(409, FOUNDATION_WORKING)
    if run.workflow_id != consolidation.BRAINSTORMING:
        raise HTTPException(409, FIDELITY_BUSY)
    try:
        server.runner().request_abort(run.id)
    except RunError as exc:
        raise HTTPException(409, str(exc)) from exc
    branch = server.config.consolidation.branch
    consolidation.migrate(server.db, server.home, repo, branch)  # the run is over now
    workdir = consolidation.workdir(server.home, repo, branch)
    if workdir is not None:
        brainstorming.archive_current_brainstorming(server, repo, workdir, current=run)
        design.reset_working_summary(workdir)
    return run.id


@router.post("/session/new")
async def new_session(server: S, p: P, repo: str) -> dict[str, Any]:
    """Archive the active session (it stays readable in History; its queued messages are cancelled)
    and start an empty one. A brainstorming session waiting for a message or its handoff, or stopped
    or failed, is aborted, and its unapproved design summary archived and removed. 409 while a
    foundation run is working or a Fidelity Consolidation is in progress. Member."""
    found = _member(server, p, repo)
    by = _sender(p)
    aborted = await _end_brainstorming(server, found)
    old = sessions.active_session(server.db, found, create=False)
    session = sessions.archive_and_create(server.db, found, by)
    _done(
        server, p, "session_new", found, aborted,
        archived=old.id if old else None, session=session.id,
    )  # fmt: skip
    return _page(server, found, session, None)


@router.post("/sessions/{session_id}/restore")
async def restore_session(server: S, p: P, repo: str, session_id: str) -> dict[str, Any]:
    """Make an archived session active again; the active one is archived (its queued
    messages cancelled). A brainstorming session that is not working is aborted, as for New session.
    409 while a foundation run is working or a Fidelity Consolidation is in progress. Member."""
    found = _member(server, p, repo)
    chosen = store.get(server.db, FoundationSession, session_id)
    if chosen is None or chosen.repo_id != found.id:
        raise HTTPException(404, f"session {session_id!r} not found")
    if chosen.status is not SessionStatus.ARCHIVED:
        raise HTTPException(409, "Only an archived session can be restored")
    aborted = await _end_brainstorming(server, found)
    session = sessions.restore(server.db, found, session_id)
    _done(
        server, p, "session_restore", found, aborted,
        session=session.id, replaced=session.restored_from,
    )  # fmt: skip
    return _page(server, found, session, None)


@router.post("/session/retry/{run_id}", status_code=202)
async def retry(server: S, p: P, repo: str, run_id: str) -> dict[str, Any]:
    """Retry a failed foundation run: the same run is resumed from the step that failed, not started
    anew. For a brainstorming session whose handoff Start could not start Fidelity Consolidation,
    that start is tried again. 404 for no such foundation run of this repo, 409 when it is not
    failed or another foundation run is active. Member."""
    found = _member(server, p, repo)
    run = store.get(server.db, Run, run_id)
    if (
        run is None
        or run.repo_id != found.id
        or run.parent_run_id is not None
        or run.workflow_id not in FOUNDATION_WORKFLOWS
    ):
        raise HTTPException(404, f"run {run_id!r} not found")
    await server.settle(run.id)  # the task that failed it may not have returned
    run = store.get(server.db, Run, run_id) or run
    if delivery.pending_fidelity_consolidation(server.db, found, run):
        _refuse_while_active(server, found)
        _done(server, p, "session_retry", found, run.id)
        await delivery.start_fidelity_consolidation(server, found, run)
        return views.run_brief(server.db, views.get_run(server.db, run.id), server.home)
    if run.status is not RunStatus.FAILED or brainstorming.busy_elsewhere(server, run.id):
        raise HTTPException(409, f"Run {run_id} is {run.status.value}; only a failed one retries")
    _refuse_while_active(server, found)
    runner = server.runner()
    try:
        runner.prepare_resume(run.id)
    except RunError as exc:
        raise HTTPException(409, str(exc)) from exc
    _done(server, p, "session_retry", found, run.id)
    await server.launch(runner, run.id)
    return views.run_brief(server.db, views.get_run(server.db, run.id), server.home)


# ------------------------------------------------------------------ question cards


class QuestionAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid")

    values: list[str] = Field(default_factory=list, description="The chosen options.")
    other: str | None = Field(default=None, description="Their own words.")


def _question(server: S, repo: Repo, by: str, item_id: str) -> SessionItem:
    """A question card of the active session (404 otherwise) still open for an answer (409)."""
    item = store.get(server.db, SessionItem, item_id)
    session = _active(server, repo, by)
    if item is None or item.session_id != session.id or item.kind is not ItemKind.QUESTION:
        raise HTTPException(404, f"question {item_id!r} not found")
    if item.payload.get("obsolete"):
        raise HTTPException(409, "The question is obsolete")
    if item.payload.get("answer") is not None:
        raise HTTPException(409, "The question is already answered")
    return item


def _check_answer(payload: dict[str, Any], values: list[str], other: str) -> None:
    """422 unless the answer fits the card: its ``select`` and its options."""
    select = payload.get("select")
    options = payload.get("options") or []
    if select == "text":
        if values:
            raise HTTPException(422, "This question is answered in words, not by choosing")
        if not other:
            raise HTTPException(422, "Write an answer")
        return
    if select == "single" and len(values) + (1 if other else 0) != 1:
        raise HTTPException(422, "Choose one option, or write your own")
    if select == "multiple" and not values and not other:
        raise HTTPException(422, "Choose at least one option")
    if other and not payload.get("allow_other"):
        raise HTTPException(422, "This question takes one of its options only")
    unknown = [v for v in values if v not in options]
    if unknown:
        raise HTTPException(422, f"Not an option: {', '.join(unknown)}")
    if len(set(values)) != len(values):
        raise HTTPException(422, "An option was chosen twice")


def _require_approver(server: S, p: Principal, repo: Repo, payload: dict[str, Any]) -> None:
    if payload.get("kind") != "approval":
        return
    if payload.get("approver") is None:
        audit.record(
            server.db,
            actor_id=p.id,
            actor_name=p.name,
            action="denied:approve",
            repo_id=repo.id,
            result="denied",
        )
        raise HTTPException(403, "The approval names no approver")
    require(server.db, p, Action.APPROVE, repo)


async def _resume_fidelity(server: S, repo: Repo) -> str | None:
    """Resume the paused Fidelity Consolidation run when everything it holds on is answered."""
    run = consolidation.resumable(server.db, server.home, repo)
    if run is None:
        return None
    runner = server.runner()
    runner.prepare_resume(run.id)
    await server.launch(runner, run.id)
    return run.id


@router.post("/session/questions/{item_id}/answer")
async def answer_question(
    server: S, p: P, repo: str, item_id: str, body: QuestionAnswer
) -> dict[str, Any]:
    """Answer a question card. A Brainstorming card's answer is said as the person's next
    message; a Fidelity Consolidation card's is recorded for that question, and the run resumes once
    nothing it holds on is left unanswered. Member (an approval: its named approver, with the
    Tech lead role). 409 when answered or obsolete, 422 when it doesn't fit the card."""
    found = _member(server, p, repo)
    by = _sender(p)
    item = _question(server, found, by, item_id)
    payload = item.payload
    _require_approver(server, p, found, payload)
    values = list(body.values)
    other = (body.other or "").strip()
    _check_answer(payload, values, other)
    text = "; ".join([*values, *([other] if other else [])])
    resumed = None
    if payload.get("source") == "fidelity":
        try:
            consolidation.answer(
                server.db,
                server.home,
                found,
                server.config.consolidation.branch,
                {str(payload["question_id"]): text},
                by,
            )
        except InputError as exc:
            raise HTTPException(422, str(exc)) from exc
    answer = {"values": values, "other": other or None, "by": by, "at": utcnow().isoformat()}
    updated = sessions.update_payload(server.db, item, answer=answer)
    if payload.get("source") == "fidelity":
        resumed = await _resume_fidelity(server, found)
    else:
        await _say(server, p, found, text, [])
    _done(
        server,
        p,
        "session_answer",
        found,
        resumed,
        item_id=item.id,
        question=payload.get("question_id"),
    )
    return {"item": item_json(updated), "resumed_run": resumed}


# ------------------------------------------------------------------ the handoff card


class HandoffDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    choice: Literal["start", "keep_talking"] = Field(
        description="start: approve the design summary and start Fidelity Consolidation;"
        " keep_talking: go on with the Brainstorming."
    )


@router.post("/session/handoff/{item_id}")
async def decide_handoff(
    server: S, p: P, repo: str, item_id: str, body: HandoffDecision
) -> dict[str, Any]:
    """Decide the handoff card. ``start`` approves the design summary (by whoever clicks) and, once
    the brainstorming has recorded it, starts Fidelity Consolidation; ``keep_talking`` lets the
    Brainstorming go on with the next message. Any project member. 404 for no such card, 409 when it
    is already decided or its brainstorming no longer waits for it."""
    found = _member(server, p, repo)
    by = _sender(p)
    session = _active(server, found, by)
    item = store.get(server.db, SessionItem, item_id)
    if item is None or item.session_id != session.id or item.kind is not ItemKind.HANDOFF:
        raise HTTPException(404, f"handoff {item_id!r} not found")
    if item.run_id is not None:
        await server.settle(item.run_id)  # the task that paused it may not have returned
    item = store.get(server.db, SessionItem, item_id) or item
    if item.payload.get("decision") is not None:
        raise HTTPException(409, "The handoff is already decided")
    run = store.get(server.db, Run, item.run_id) if item.run_id is not None else None
    waiting = views.waiting_handoff(server.home, run) if run is not None else None
    if (
        run is None
        or waiting is None
        or waiting.get("handoff") != item.payload.get("round")
        or brainstorming.busy_elsewhere(server, run.id)
    ):
        raise HTTPException(409, "The brainstorming is not waiting for this handoff")
    runner = server.runner()
    try:
        runner.prepare_resume(run.id, handoff=body.choice, by=by)
    except RunError as exc:
        raise HTTPException(409, str(exc)) from exc
    decision = {"choice": body.choice, "by": by, "actor_id": p.id, "at": utcnow().isoformat()}
    updated = sessions.update_payload(server.db, item, decision=decision)
    _done(server, p, "session_handoff", found, run.id, item_id=item.id, choice=body.choice)
    await server.launch(runner, run.id)
    return {"item": item_json(updated), "run_id": run.id}
