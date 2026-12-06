"""Records of a foundation session and its items."""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Any, ClassVar

from pydantic import Field

from compose.consolidation import compat
from compose.core.db import utcnow
from compose.core.models import Record


class SessionStatus(StrEnum):
    ACTIVE = "active"
    ARCHIVED = "archived"


class ItemKind(StrEnum):
    CHAPTER_STARTED = "chapter_started"
    MESSAGE = "message"
    REPLY = "reply"
    ACTIVITY = "activity"
    QUESTION = "question"
    HANDOFF = "handoff"
    RUN_STATUS = "run_status"
    CLOSING = "closing"


class Phase(StrEnum):
    BRAINSTORMING = "brainstorming"
    FIDELITY_CONSOLIDATION = "fidelity_consolidation"

    @classmethod
    def _missing_(cls, value: object) -> Phase | None:
        """A phase stored under its legacy name (``brainstorm``, ``fidelity_review``)."""
        current = compat.PHASES.get(value) if isinstance(value, str) else None
        return cls(current) if current else None


class FoundationSession(Record):
    TABLE: ClassVar[str] = "foundation_sessions"

    id: str
    repo_id: str
    status: SessionStatus = SessionStatus.ACTIVE
    version: int = 0
    created_at: datetime = Field(default_factory=utcnow)
    created_by: str | None = None
    archived_at: datetime | None = None
    restored_from: str | None = None


class SessionItem(Record):
    TABLE: ClassVar[str] = "session_items"
    JSON_FIELDS: ClassVar[frozenset[str]] = frozenset({"payload"})

    id: str
    session_id: str
    seq: int
    chapter: int = 0
    kind: ItemKind
    at: datetime = Field(default_factory=utcnow)
    by: str | None = None
    run_id: str | None = None
    key: str | None = None  # idempotency key, unique per session
    payload: dict[str, Any] = Field(default_factory=dict)
