"""Map a foundation run's events into its repo's session thread.

``SessionSink`` is a ``Runner.on_event`` callback: every event of a brainstorming session or
consolidation run becomes (or updates) an item of the repo's active session. Items are keyed by the
event's line number in the run's log, so replaying the log adds nothing twice.
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from compose.consolidation import memory, questions
from compose.consolidation import service as consolidation
from compose.consolidation.summary import CONSOLIDATION_DIR
from compose.core import store as core_store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run
from compose.runner.state import RunFiles
from compose.session import store
from compose.session.blocks import HandoffBlock, QuestionBlock, parse_reply
from compose.session.models import ItemKind, Phase, SessionItem

log = logging.getLogger(__name__)

FOUNDATION_WORKFLOWS = frozenset({"brainstorming", "consolidation", "consolidation-validate"})

_READ_TOOLS = frozenset({"read", "read_file", "view", "cat"})
_SEARCH_TOOLS = frozenset({"grep", "glob", "search", "find", "websearch", "web_search"})
_WRITE_TOOLS = frozenset(
    {"write", "edit", "multiedit", "write_file", "edit_file", "create_file", "str_replace_editor"}
)
_PATH_KEYS = ("file_path", "notebook_path", "path")
_QUERY_KEYS = ("pattern", "query", "q")
NEXT_STEP = {"PASS": "merge", "FAIL": "fix"}  # what the closing card says comes next


def step_label(step_id: str | None) -> str | None:
    """What a step is doing, in words (the wording the Fidelity workspace used to build)."""
    if not step_id:
        return None
    normalized = step_id.lower().replace("_", "-").replace(".", "-")
    if "question" in normalized:
        return "Reviewing grouped questions"
    if normalized == "review":  # the brainstorming session's reviewer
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


# Steps that only hold other steps: their children are the activity, so they would repeat it.
_CONTAINER_STEPS = frozenset({"do-while", "while", "if", "switch", "fan-out", "workflow"})


def activity_label(event: dict[str, Any]) -> str | None:
    """A person-readable label for a run event, or None when it is noise."""
    kind = event.get("type")
    if kind == "step_started":
        if event.get("quiet") or event.get("step_type") in _CONTAINER_STEPS:
            return None
        return step_label(event.get("step_id"))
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


def written_document(event: dict[str, Any]) -> str | None:
    """The consolidation document an engine tool call writes, as ``.consolidation/<doc>.md``
    (whether the engine gave the path absolute or relative to its worktree), else None."""
    inner = event.get("event") or {}
    if inner.get("kind") != "tool_call":
        return None
    if str(inner.get("name") or "").lower() not in _WRITE_TOOLS:
        return None
    parts = PurePosixPath(_first(inner.get("input") or {}, _PATH_KEYS).replace("\\", "/")).parts
    if CONSOLIDATION_DIR not in parts:
        return None
    inside = parts[len(parts) - parts[::-1].index(CONSOLIDATION_DIR) :]
    relative = "/".join(inside)
    if not inside or ".." in inside or not memory.is_document(relative):
        return None
    return f"{CONSOLIDATION_DIR}/{relative}"


@dataclass
class _RunInfo:
    repo_id: str
    phase: Phase


class SessionSink:
    """Posts a foundation run's events into the repo's session. Never raises into the run."""

    def __init__(
        self, db: Database, home: Home, consolidation_branch: str = "consolidation"
    ) -> None:
        self.db = db
        self.home = home
        self.consolidation_branch = consolidation_branch
        self._runs: dict[str, _RunInfo | None] = {}
        self._cursor: dict[str, tuple[int, int]] = {}  # run id -> (bytes read, lines counted)
        self._talking: set[str] = set()  # exec ids of conversation steps (their text goes live)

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
        elif kind == "approval_refused":
            self._approval_refused(session, run_id, key)
        elif kind == "step_started":
            if event.get("step_type") == "conversation" and info.phase is Phase.BRAINSTORMING:
                self._talking.add(str(event.get("exec_id")))
            self._step_started(session, run_id, event)
        elif kind == "step_finished":
            self._step_finished(session, run_id, event)
            if info.phase is Phase.FIDELITY_CONSOLIDATION:
                self._track(session, repo, {})
        elif kind == "engine_event":
            self._engine_event(session, run_id, event)
            written = (
                written_document(event) if info.phase is Phase.FIDELITY_CONSOLIDATION else None
            )
            if written is not None:
                self._track(session, repo, {written: "updating"})
        elif kind == "run_paused":
            payload = {
                "state": "paused",
                "reason": event.get("reason"),
                "step_id": event.get("step_id"),
            }
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "done")  # waiting, not working
            if info.phase is Phase.FIDELITY_CONSOLIDATION:
                self._sync_questions(session, repo, run_id)
        elif kind == "run_finished" and event.get("status") in ("failed", "aborted"):
            status = str(event["status"])
            payload = {"state": status, "error": event.get("error") or event.get("reason")}
            if status == "failed":
                payload["retry"] = True  # the card's Retry reruns this run
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "failed" if status == "failed" else "skipped")
        elif kind == "run_finished":  # completed: an item all the same, so the state changes
            payload = {"state": str(event.get("status") or "completed")}
            store.append(self.db, session, ItemKind.RUN_STATUS, payload, run_id=run_id, key=key)
            self._close_running(session, run_id, "done")
            if info.phase is Phase.FIDELITY_CONSOLIDATION:
                self._closing(session, repo, run_id, event)

    # ------------------------------------------------------------------ documents

    def _fidelity_chapter(self, session: Any) -> SessionItem | None:
        """The current chapter's ``chapter_started`` item, when it is a Fidelity Consolidation."""
        found = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND kind = ?",
            (session.id, ItemKind.CHAPTER_STARTED.value),
            order_by="seq DESC LIMIT 1",
        )
        if found and found[0].payload.get("phase") == Phase.FIDELITY_CONSOLIDATION.value:
            return found[0]
        return None

    def _track(self, session: Any, repo: Repo, changes: dict[str, str]) -> list[dict[str, str]]:
        """Record ``changes`` (path -> state) in the chapter's ``documents``; with none, a
        step has finished: each document it was ``updating`` is ``changed`` when it has a
        published version in ``.compose/memory/`` (of the repo's checkout), else ``added``."""
        chapter = self._fidelity_chapter(session)
        if chapter is None:
            return []
        documents = {d["path"]: d["state"] for d in chapter.payload.get("documents") or []}
        updated = {**documents, **changes}
        if not changes:
            root = Path(repo.path)
            for path, state in documents.items():
                if state == "updating":
                    relative = path.removeprefix(f"{CONSOLIDATION_DIR}/")
                    published = (root / memory.published_path(relative)).is_file()
                    updated[path] = "changed" if published else "added"
        listed = [{"path": path, "state": state} for path, state in updated.items()]
        if updated != documents:
            store.update_payload(self.db, chapter, documents=listed)
        return listed

    def _closing(self, session: Any, repo: Repo, run_id: str, event: dict[str, Any]) -> None:
        """The closing card: the documents the review added or changed, its verdict and
        what comes next (merge on PASS, fix on FAIL)."""
        documents = [
            {"path": d["path"], "change": d["state"]}
            for d in self._track(session, repo, {})
            if d["state"] in ("changed", "added")
        ]
        verdict = (event.get("outputs") or {}).get("verdict") or self._verdict(run_id)
        payload = {
            "documents": documents,
            "verdict": verdict,
            "next_step": NEXT_STEP.get(verdict or ""),
        }
        key = f"{run_id}:closing"
        store.append(self.db, session, ItemKind.CLOSING, payload, run_id=run_id, key=key)

    def _verdict(self, run_id: str) -> str | None:
        """The result its ``verdict`` step recorded (PASS or FAIL), if it ran."""
        try:
            completed = RunFiles(self.home.run_dir(run_id)).read_state().completed
        except (OSError, ValueError):
            return None
        for step in completed.values():
            if step.step_id == "verdict":
                result = (step.result.get("output") or {}).get("result")
                return str(result) if result else None
        return None

    def _sync_questions(self, session: Any, repo: Repo, run_id: str) -> None:
        """Fidelity Consolidation's questions as cards: each one not yet in the thread is added,
        and the cards of questions that have become obsolete are marked so."""
        where = consolidation.workdir(self.home, repo, self.consolidation_branch)
        if where is None:
            return
        for question in questions.load(where / consolidation.QUESTIONS_PATH):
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
                "required": question.kind not in consolidation.NOT_HOLDING,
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
        # the turn's last message was already said while it ran: it only gains the flags
        said = self._said(session, run_id, event.get("exec_id"), event.get("text") or "")
        if said is not None:
            extra = {k: v for k, v in payload.items() if k != "text"}
            if extra:
                store.update_payload(self.db, said, **extra)
        else:
            store.append(self.db, session, ItemKind.REPLY, payload, run_id=run_id, key=key)
        if isinstance(block, QuestionBlock):
            question = {
                "question_id": question_id or f"B-{event.get('turn')}",
                "source": "brainstorming",
                **block.model_dump(),
                "required": True,
                "answer": None,
                "obsolete": False,
            }
            card = store.append(
                self.db, session, ItemKind.QUESTION, question, run_id=run_id, key=f"{key}:q"
            )
            self._obsolete_open_cards(session, keep=card.id)

    def _review_reply(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        """What the reviewer said when it did not pass the summary: its prose, and its
        question as a Brainstorming card (answered like any other)."""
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
        self._obsolete_open_cards(session)

    def _obsolete_open_cards(self, session: Any, keep: str | None = None) -> None:
        """Brainstorming cards still open when a newer card or the handoff card is posted are
        marked obsolete: an answer to one would reach a later turn out of place."""
        rows = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND kind = ? AND json_extract(payload_json, '$.source') = "
            "'brainstorming'",
            (session.id, ItemKind.QUESTION.value),
        )
        for item in rows:
            if item.id == keep or item.payload.get("obsolete"):
                continue
            if item.payload.get("answer") is None:
                store.update_payload(self.db, item, obsolete=True)

    def _approval_refused(self, session: Any, run_id: str, key: str) -> None:
        """A brainstorming turn's approval that its speaker may not give (a brainstorming session
        from before the handoff card, approved in its chat): said in the thread, not lost."""
        text = (
            "The design summary was not approved: approving it needs the Tech lead role."
            " It stays a draft; someone with that role can approve it."
        )
        store.append(self.db, session, ItemKind.REPLY, {"text": text}, run_id=run_id, key=key)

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
                    Phase.BRAINSTORMING
                    if run.workflow_id == "brainstorming"
                    else Phase.FIDELITY_CONSOLIDATION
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

    @staticmethod
    def _say_key(run_id: str, exec_id: Any, text: str) -> str:
        return f"{run_id}:say:{exec_id}:{hashlib.sha1(text.encode()).hexdigest()[:12]}"

    def _said(self, session: Any, run_id: str, exec_id: Any, text: str) -> SessionItem | None:
        """The reply already posted for this text while its turn ran, if any."""
        found = core_store.select(
            self.db,
            SessionItem,
            "session_id = ? AND key = ?",
            (session.id, self._say_key(run_id, exec_id, text)),
        )
        return found[0] if found else None

    def _engine_event(self, session: Any, run_id: str, event: dict[str, Any]) -> None:
        inner = event.get("event") or {}
        exec_id = event.get("exec_id")
        if inner.get("kind") == "message" and str(exec_id) in self._talking:
            # what the agent says reaches the thread as it says it, not when its turn ends
            text = str(inner.get("text") or "")
            prose = parse_reply(text)[0]
            if prose.strip():
                key = self._say_key(run_id, exec_id, text)
                store.append(self.db, session, ItemKind.REPLY, {"text": prose}, run_id=run_id, key=key)
            return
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
