"""The work item record and the fixed values its fields take."""

from __future__ import annotations

from datetime import datetime
from typing import ClassVar, Literal

from pydantic import Field

from compose.core.db import utcnow
from compose.core.models import Record

ItemType = Literal["feature", "bug"]
Priority = Literal["P0", "P1", "P2"]
StartMode = Literal["manual", "auto"]
EngineName = Literal["auto", "claude", "copilot"]
Source = Literal["manual", "jira", "azure_devops", "github"]

INPUTS = frozenset({"with_constitution", "with_checklist", "skip_clarify"})
WORKFLOWS: dict[str, str] = {"feature": "automated", "bug": "bugfix"}
RETRY_WORKFLOWS: dict[str, str] = {"feature": "automated-retry", "bug": "bugfix-retry"}
LABELS: dict[str, str] = {"feature": "feat/", "bug": "fix/"}


class WorkItem(Record):
    TABLE: ClassVar[str] = "work_items"
    JSON_FIELDS: ClassVar[frozenset[str]] = frozenset({"inputs", "run_ids"})

    id: str  # "CB-<n>"
    number: int
    repo_id: str
    type: ItemType
    title: str
    spec: str
    priority: Priority = "P2"
    start_mode: StartMode = "manual"
    engine: EngineName = "auto"
    inputs: dict[str, bool] = Field(default_factory=dict)
    source: Source = "manual"
    source_key: str | None = None
    created_by: str
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
    feature_id: str | None = None
    run_ids: list[str] = Field(default_factory=list)  # oldest first
    start_error: str | None = None  # why an automatic start was refused
    abort_reason: str | None = None
    aborted_by: str | None = None

    @property
    def workflow(self) -> str:
        return WORKFLOWS[self.type]

    @property
    def retry_workflow(self) -> str:
        return RETRY_WORKFLOWS[self.type]

    @property
    def label(self) -> str:
        return LABELS[self.type]

    @property
    def latest_run_id(self) -> str | None:
        return self.run_ids[-1] if self.run_ids else None
