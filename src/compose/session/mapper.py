"""Map a foundation run's events into its repo's session thread.

``SessionSink`` is a ``Runner.on_event`` callback: every event of a brainstorm or clarity
run becomes (or updates) an item of the repo's active session. Items are keyed by the
event's line number in the run's log, so replaying the log adds nothing twice.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from compose.clarity import questions
from compose.clarity import service as clarity
from compose.core import store as core_store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run
from compose.runner.state import RunFiles
from compose.session import store
from compose.session.blocks import HandoffBlock, QuestionBlock, parse_reply
from compose.session.models import ItemKind, Phase, SessionItem

log = logging.getLogger(__name__)

FOUNDATION_WORKFLOWS = frozenset({"brainstorm", "clarity", "clarity-validate"})

_READ_TOOLS = frozenset({"read", "read_file", "view", "cat"})
_SEARCH_TOOLS = frozenset({"grep", "glob", "search", "find", "websearch", "web_search"})
_PATH_KEYS = ("file_path", "notebook_path", "path")
_QUERY_KEYS = ("pattern", "query", "q")


def step_label(step_id: str | None) -> str | None:
    """What a step is doing, in words (the wording the Fidelity workspace used to build)."""
    if not step_id:
        return None
    normalized = step_id.lower().replace("_", "-").replace(".", "-")
    if "question" in normalized:
        return "Reviewing grouped questions"
    if normalized == "review":  # the brainstorm's reviewer
        return "Reviewing the design"
    if "validat" in normalized:
        return "Validating foundation documents"
    if any(word in normalized for word in ("draft", "generat", "write")):
        return "Drafting project documents"
    if "design-summary" in normalized:
        return "Checking the approved design summary"
    if "commit" in normalized or "save" in normalized:
        return "Saving foundation changes"
    if "merge" in normalized or "publish" in normalized:
        return "Publishing approved foundation changes"
    if "talk" in normalized or "conversation" in normalized:
        return "Discussing the design"
    if "check" in normalized:
        return "Checking foundation coverage"
    readable = " ".join(part for part in normalized.split("-") if part)
    return f"Working on {readable}" if readable else None


def _first(args: dict[str, Any], keys: tuple[str, ...]) -> str:
    return next((str(args[k]) for k in keys if args.get(k)), "")


def activity_label(event: dict[str, Any]) -> str | None:
    """A person-readable label for a run event, or None when it is noise."""
    kind = event.get("type")
    if kind == "step_started":
        return None if event.get("quiet") else step_label(event.get("step_id"))
    if kind == "engine_event":
        inner = event.get("event") or {}
        if inner.get("kind") != "tool_call":
            return None
        name = str(inner.get("name") or "").lower()
        args = inner.get("input") or {}
        if name in _READ_TOOLS and (path := _first(args, _PATH_KEYS)):
            return f"Read {path}"
        if name in _SEARCH_TOOLS and (query := _first(args, _QUERY_KEYS)):
            return f"Searched for '{query}'"
    return None


@dataclass
class _RunInfo:
    repo_id: str
    phase: Phase


class SessionSink:
    """Posts a foundation run's events into the repo's session. Never raises into the run."""

    def __init__(self, db: Database, home: Home, clarity_branch: str = "clarity") -> None:
        self.db = db
        self.home = home
        self.clarity_branch = clarity_branch
        self._runs: dict[str, _RunInfo | None] = {}
        self._cursor: dict[str, tuple[int, int]] = {}  # run id -> (bytes read, lines counted)

    def __call__(self, event: dict[str, Any]) -> None:
        try:
            self._handle(event)
        except Exception:
            log.exception("could not post %s event into the session", event.get("type"))

    # ------------------------------------------------------------------ dispatch

    def _handle(self, event: dict[str, Any]) -> None:
        run_id = event.get("run_id")
        kind = event.get("type")
        if not isinstance(run_id, str) or not isinstance(kind, str):
            return
        info = self._info(run_id)
        if info is None:
            return
        repo = core_store.get(self.db, Repo, info.repo_id)
        if repo is None:
            return
        session = store.active_session(self.db, repo)
        if session is None:
            return
        key = self._key(run_id, event)
        by = event.get("by")
        if kind == "run_started":
            self._chapter(session, info.phase, run_id, key)
        elif kind == "person_message":
            self._person_message(session, run_id, event, key, by)
        elif kind == "agent_reply":
            self._agent_reply(session, run_id, event, key)
        elif kind == "review_reply":
            self._review_reply(session, run_id, event)
        elif kind == "handoff_waiting":
            self._handoff(session, run_id, event)
        elif kind == "handoff_decided":
            self._handoff_decided(session, run_id, event)
        elif kind == "step_started":
            self._step_started(session, run_id, event)
        elif kind == "step_finished":
            self._step_finished(session, run_id, event)
        elif kind == "engine_event":
            self._engine_event(session, run_id, event)
        elif kind == "run_paused":
            payload = {
                "state": "paused",
                "reason": event.get("reason"),
                "step_id": event.get("step_id"),
            }
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "done")  # waiting, not working
            if info.phase is Phase.FIDELITY_REVIEW:
                self._sync_questions(session, repo, run_id)
        elif kind == "run_finished" and event.get("status") in ("failed", "aborted"):
            status = str(event["status"])
            payload = {"state": status, "error": event.get("error") or event.get("reason")}
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "failed" if status == "failed" else "skipped")
        elif kind == "run_finished":  # completed: an item all the same, so the state changes
            payload = {"state": str(event.get("status") or "completed")}
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "done")

    def _sync_questions(self, session: Any, repo: Repo, run_id: str) -> None:
        """Fidelity Review's questions as cards: each one not yet in the thread is added,
        and the cards of questions that have become obsolete are marked so."""
        where = clarity.workdir(self.home, repo, self.clarity_branch)
        if where is None:
            return
        for question in questions.load(where / clarity.QUESTIONS_PATH):
            key = f"fidelity:{question.id}"
            found = core_store.select(
                self.db, SessionItem, "session_id = ? AND key = ?", (session.id, key)
            )
            if found:
                if question.obsolete and not found[0].payload.get("obsolete"):
                    store.update_payload(self.db, found[0], obsolete=True)
                continue
            if question.obsolete:
                continue
            payload: dict[str, Any] = {
                "question_id": question.id,
                "source": "fidelity",
                "kind": question.kind,
                "approver": question.approver,
                "select": question.effective_select,
                "prompt": question.question,
                "details": question.details,
                "options": question.options,
                "recommended": [question.recommended] if question.recommended else [],
                "allow_other": question.free_text,
                "required": question.kind not in clarity.NOT_HOLDING,
                "answer": None,
                "obsolete": False,
            }
            store.append(self.db, session, ItemKind.QUESTION, payload, run_id=run_id, key=key)

    def _person_message(
        self, session: Any, run_id: str, event: dict[str, Any], key: str, by: Any
    ) -> None:
        """The messages the session delivered for this turn (``turn_id`` ``run:turn``) are
        marked sent; a message said elsewhere (the CLI, the older routes) is added."""
        turn_id = f"{run_id}:{event.get('turn')}"
        delivered = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND kind = ? AND json_extract(payload_json, '$.turn_id') = ?",
            (session.id, ItemKind.MESSAGE.value, turn_id),
        )
        for item in delivered:
            if item.payload.get("delivery") != "sent":
                store.update_payload(self.db, item, delivery="sent")
        if not delivered:
            payload = {"text": event.get("text") or "", "attachments": [], "delivery": "sent"}
            store.append(self.db, session, ItemKind.MESSAGE, payload, by=by, run_id=run_id, key=key)

    def _agent_reply(
        self,
        session: Any,
        run_id: str,
        event: dict[str, Any],
        key: str,
        question_id: str | None = None,
    ) -> None:
        prose, block, warnings = parse_reply(event.get("text") or "")
        payload: dict[str, Any] = {"text": prose}
        if isinstance(block, HandoffBlock):
            payload["handoff_requested"] = True  # the review flow (not a card) acts on this
        if warnings:
            log.warning("agent reply %s: %s", key, "; ".join(warnings))
            payload["warnings"] = warnings
        store.append(self.db, session, ItemKind.REPLY, payload, run_id=run_id, key=key)
        if isinstance(block, QuestionBlock):
            question = {
                "question_id": question_id or f"B-{event.get('turn')}",
                "source": "brainstorm",
                **block.model_dump(),
                "required": True,
                "answer": None,
                "obsolete": False,
            }
            store.append(
                self.db, session, ItemKind.QUESTION, question, run_id=run_id, key=f"{key}:q"
            )

    def _review_reply(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        """What the reviewer said when it did not pass the summary: its prose, and its
        question as a Brainstorm card (answered like any other)."""
        round_ = event.get("round")
        key = f"{run_id}:review:{round_}"
        self._agent_reply(session, run_id, event, key, question_id=f"R-{round_}")

    def _handoff(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        """The handoff card, once per round (a resumed run that waits again adds none)."""
        payload = {
            "round": event.get("round"),
            "recap_markdown": event.get("recap_markdown") or "",
            "summary_revision": event.get("summary_revision"),
            "fixes": list(event.get("fixes") or []),
            "decision": None,
        }
        key = f"{run_id}:handoff:{event.get('round')}"
        store.append(self.db, session, ItemKind.HANDOFF, payload, run_id=run_id, key=key)

    def _handoff_decided(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        """A decision taken outside the card (the CLI) marks the card decided too; one the
        card took is already there."""
        key = f"{run_id}:handoff:{event.get('round')}"
        found = core_store.select(
            self.db, SessionItem, "session_id = ? AND key = ?", (session.id, key)
        )
        if found and found[0].payload.get("decision") is None:
            decision = {"choice": event.get("choice"), "by": event.get("by"), "at": event.get("at")}
            store.update_payload(self.db, found[0], decision=decision)

    def _info(self, run_id: str) -> _RunInfo | None:
        if run_id not in self._runs:
            run = core_store.get(self.db, Run, run_id)
            foundation = (
                run is not None
                and run.parent_run_id is None
                and run.workflow_id in FOUNDATION_WORKFLOWS
            )
            if run is None or not foundation:
                self._runs[run_id] = None
            else:
                phase = (
                    Phase.BRAINSTORM if run.workflow_id == "brainstorm" else Phase.FIDELITY_REVIEW
                )
                self._runs[run_id] = _RunInfo(run.repo_id, phase)
        return self._runs[run_id]

    # ------------------------------------------------------------------ keys

    def _key(self, run_id: str, event: dict[str, Any]) -> str:
        """``run:seq`` where seq is the event's line in the run's log (what a replay sees)."""
        seq = event.get("seq") or self._seq(run_id)
        if seq:
            return f"{run_id}:{seq}"
        parts = (event.get("type"), event.get("step_id"), event.get("exec_id"), event.get("turn"))
        return f"{run_id}:" + ":".join("" if p is None else str(p) for p in parts)

    def _seq(self, run_id: str) -> int:
        """The line number of the event just appended to the run's log (0 if unreadable)."""
        path = RunFiles(self.home.run_dir(run_id)).log
        offset, lines = self._cursor.get(run_id, (0, 0))
        try:
            with path.open("rb") as fh:
                fh.seek(offset)
                chunk = fh.read()
        except OSError:
            return 0
        end = chunk.rfind(b"\n") + 1  # only whole lines
        self._cursor[run_id] = (offset + end, lines + chunk.count(b"\n", 0, end))
        return self._cursor[run_id][1]

    # ------------------------------------------------------------------ items

    def _chapter(self, session: Any, phase: Phase, run_id: str, key: str) -> None:
        if store.current_chapter(self.db, session.id)[1] != phase:
            store.append(
                self.db,
                session,
                ItemKind.CHAPTER_STARTED,
                {"phase": phase.value},
                run_id=run_id,
                key=key,
            )

    def _activity(self, session: Any, run_id: str, exec_id: Any) -> SessionItem | None:
        found = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND key = ?",
            (session.id, f"{run_id}:act:{exec_id}"),
        )
        return found[0] if found else None

    def _step_started(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        label = activity_label(event)
        if label is None or not event.get("exec_id"):
            return
        payload = {
            "label": label,
            "state": "running",
            "detail": None,
            "step_id": event.get("step_id"),
        }
        key = f"{run_id}:act:{event['exec_id']}"
        store.append(self.db, session, ItemKind.ACTIVITY, payload, run_id=run_id, key=key)

    def _step_finished(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        state = {"completed": "done", "failed": "failed", "skipped": "skipped"}.get(
            str(event.get("status"))
        )
        item = self._activity(session, run_id, event.get("exec_id"))
        if item is not None and state is not None and item.payload.get("state") != state:
            store.update_payload(self.db, item, state=state)

    def _engine_event(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        label = activity_label(event)
        if label is None:
            return
        item = self._activity(session, run_id, event.get("exec_id"))
        running = item is not None and item.payload.get("state") == "running"
        if item is not None and running and item.payload.get("detail") != label:
            store.update_payload(self.db, item, detail=label)

    def _close_running(self, session: Any, run_id: str, state: str) -> None:
        rows = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND run_id = ? AND kind = ?",
            (session.id, run_id, ItemKind.ACTIVITY.value),
        )
        for item in rows:
            if item.payload.get("state") == "running":
                store.update_payload(self.db, item, state=state)
