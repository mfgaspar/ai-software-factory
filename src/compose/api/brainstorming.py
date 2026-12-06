"""Starting and continuing a repo's brainstorming run: shared by the brainstorming routes and the
session's message delivery. (No postponed annotations: FastAPI reads the routes' ones.)"""

import asyncio
from pathlib import Path
from typing import TYPE_CHECKING, Any

from fastapi import HTTPException

from compose.consolidation import design
from compose.consolidation import service as consolidation
from compose.consolidation import sessions as brainstorming_sessions
from compose.core import locks, store
from compose.core.locks import LockHeld
from compose.core.models import Repo, Run, RunStatus
from compose.runner.runner import Runner
from compose.runner.state import RunFiles
from compose.session.models import ItemKind, SessionItem
from compose.tracking import views

if TYPE_CHECKING:
    from compose.api.app import Server

NONE_WAITING = "No brainstorming session is waiting for a message"
TALK = "talk"  # the brainstorming workflow's conversation step


def refuse_for_handoff(server: "Server", run: Run) -> None:
    """409 when the brainstorming waits for the handoff decision, not a message, naming the
    session route that decides it."""
    if run.status is not RunStatus.PAUSED or views.waiting_handoff(server.home, run) is None:
        return
    repo = store.get(server.db, Repo, run.repo_id)
    cards = [
        c
        for c in store.select(
            server.db,
            SessionItem,
            "run_id = ? AND kind = ?",
            (run.id, ItemKind.HANDOFF.value),
            order_by="seq DESC",
        )
        if c.payload.get("decision") is None
    ]
    name = repo.name if repo else "{repo}"
    where = f"/repos/{name}/session/handoff/{cards[0].id if cards else '{item_id}'}"
    raise HTTPException(
        409,
        "The brainstorming is waiting for the handoff decision, not a message: decide it with"
        f' POST {where} {{"choice": "start" | "keep_talking"}}',
    )


def busy_elsewhere(server: "Server", run_id: str) -> bool:
    """Whether a task here other than the caller's own is executing the run (a run's task
    that has just returned delivers into the same run)."""
    return server.busy(run_id) and server.tasks.get(run_id) is not asyncio.current_task()


def brainstorming_run(server: "Server", found: Repo) -> Run | None:
    """The run holding the foundation lock when it is a brainstorming session."""
    held = consolidation.foundation_run(server.db, found)
    return held if held is not None and held.workflow_id == consolidation.BRAINSTORMING else None


def reserve_brainstorming(server: "Server", found: Repo) -> locks.Lock:
    """The repo's lock for a new brainstorming session; 409 while a foundation run holds it."""
    try:
        reservation = locks.acquire(server.db, locks.repo_lock_key(found.id))
    except LockHeld as exc:
        held = consolidation.foundation_run(server.db, found)
        detail = (
            consolidation.foundation_refusal(found, held.id, held.workflow_id, held.status)
            if held is not None
            else f"Repo {found.name} already has an active foundation run ({exc.info.run_id})"
        )
        raise HTTPException(409, detail) from exc
    reservation.keep_alive()
    held = consolidation.foundation_run(server.db, found)
    if held is not None:
        reservation.release()
        raise HTTPException(
            409, consolidation.foundation_refusal(found, held.id, held.workflow_id, held.status)
        )
    return reservation


def latest_brainstorming(server: "Server", found: Repo) -> Run | None:
    runs = store.select(
        server.db,
        Run,
        "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
        (found.id, consolidation.BRAINSTORMING),
        "created_at DESC, id DESC",
    )
    return runs[0] if runs else None


def archive_current_brainstorming(
    server: "Server", found: Repo, workdir: Path, *, current: Run | None = None
) -> None:
    run = current or latest_brainstorming(server, found)
    if run is not None:
        brainstorming_sessions.archive_working_summary(server.home.run_dir(run.id), workdir)


def create_brainstorming(
    server: "Server",
    found: Repo,
    inputs: dict[str, Any],
    by: str | None,
    reservation: locks.Lock,
) -> tuple[Runner, Run]:
    """A new brainstorming (not launched yet) on a fresh working summary, holding
    ``reservation``; the last one's summary is archived first."""
    workdir = consolidation.workdir(  # the reservation is ours: migrate first
        server.home, found, server.config.consolidation.branch, create=True, locked=True
    )
    assert workdir is not None
    archive_current_brainstorming(server, found, workdir)
    design.reset_working_summary(workdir)
    runner = server.runner()
    run = runner.create_run(
        found, consolidation.BRAINSTORMING, inputs, started_by=by, repo_lock=reservation
    )
    return runner, run


def prepare_send(
    server: "Server", run: Run, message: str, by: str | None, can_approve: bool
) -> tuple[Runner, int]:
    """Give a paused or failed brainstorming its next message (not launched yet); the runner
    to launch it with and the turn the message starts. A failed one reruns its failed turn
    first: the message is queued for the turn after it. 409 when a task here is still
    executing it or it waits for no message."""
    if busy_elsewhere(server, run.id):
        raise HTTPException(409, NONE_WAITING)
    refuse_for_handoff(server, run)
    runner = server.runner()
    if run.status is RunStatus.FAILED:
        state = RunFiles(server.home.run_dir(run.id)).read_state()
        rerun = int((state.conversations.get(TALK) or {}).get("turn") or 0) + 1
        runner.queue_message(run.id, message, by, can_approve=can_approve)
        runner.prepare_resume(run.id)
        return runner, rerun + 1
    waiting = views.waiting_message(server.home, run)
    if waiting is None:
        raise HTTPException(409, NONE_WAITING)
    runner.prepare_resume(run.id, message=message, by=by, can_approve=can_approve)
    return runner, int(waiting.get("turn") or 0) + 1


async def send(server: "Server", run: Run, message: str, by: str | None, can_approve: bool) -> int:
    """``prepare_send``, then run it; the turn the message starts. ``can_approve``: whether
    the speaker may approve the design summary on that turn."""
    runner, turn = prepare_send(server, run, message, by, can_approve)
    await server.launch(runner, run.id)
    return turn
