"""Work item actions: create, edit, delete, start, pause, resume, retry, abort, and the view.

Actions that run something take the API's :class:`~compose.api.app.Server` through
:class:`Host`, so the run executes in the server process like any run started there.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any, Protocol

from pydantic import ValidationError

from compose.access import settings
from compose.access.models import RepoSettings
from compose.clarity import service as clarity
from compose.core import store
from compose.core.db import Database, utcnow
from compose.core.home import Home
from compose.core.models import ExecStatus, Feature, Repo, Run, RunStatus, StepExec
from compose.runner.runner import Runner
from compose.runner.state import RunFiles
from compose.tracking import aggregate
from compose.workflows import loader
from compose.workflows.schema import Workflow
from compose.workitems import samples, status
from compose.workitems.models import INPUTS, WorkItem

NO_TEST_COMMAND = "Set the repo's test command before starting a bug"
EDITABLE = frozenset(
    {"type", "title", "spec", "priority", "start_mode", "engine", "inputs", "source_key"}
)


class WorkItemError(Exception):
    """The action doesn't fit the item's status (the API answers 409)."""


class Host(Protocol):
    """What the actions need from the server."""

    db: Database
    home: Home

    def runner(self) -> Runner: ...

    async def launch(self, runner: Runner, run_id: str) -> None: ...

    async def settle(self, run_id: str) -> None: ...


# ------------------------------------------------------------------ records


def get(db: Database, item_id: str) -> WorkItem | None:
    return store.get(db, WorkItem, item_id)


def items(db: Database, repo_id: str) -> list[WorkItem]:
    """A repo's work items, oldest first."""
    return store.select(db, WorkItem, "repo_id = ?", (repo_id,), "number")


def _validated(data: dict[str, Any]) -> WorkItem:
    for name in ("title", "spec"):
        value = data.get(name)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(f"A work item's {name} can't be empty")
    inputs = data.get("inputs") or {}
    if not isinstance(inputs, dict):
        raise ValueError("inputs must be an object")
    unknown = sorted(set(inputs) - INPUTS)
    if unknown:
        raise ValueError(
            f"Unknown inputs: {', '.join(unknown)} (allowed: {', '.join(sorted(INPUTS))})"
        )
    wrong = sorted(k for k, v in inputs.items() if not isinstance(v, bool))
    if wrong:
        raise ValueError(f"inputs {', '.join(wrong)} must be true or false")
    try:
        return WorkItem.model_validate(data)
    except ValidationError as exc:
        problems = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
        raise ValueError(f"Invalid work item: {problems}") from None


def create(
    db: Database,
    repo: Repo,
    *,
    by: str,
    type: str,
    title: str,
    spec: str,
    priority: str = "P2",
    start_mode: str = "manual",
    engine: str = "auto",
    inputs: dict[str, Any] | None = None,
    source: str = "manual",
    source_key: str | None = None,
) -> WorkItem:
    """Add a work item (``CB-<n>``) to ``repo``."""
    data: dict[str, Any] = {
        "id": "CB-0",
        "number": 0,
        "repo_id": repo.id,
        "type": type,
        "title": title,
        "spec": spec,
        "priority": priority,
        "start_mode": start_mode,
        "engine": engine,
        "inputs": dict(inputs or {}),
        "source": source,
        "source_key": source_key,
        "created_by": by,
    }
    _validated(data)  # before the number is taken
    n = settings.next_item_number(db)
    item = _validated({**data, "id": f"CB-{n}", "number": n})
    item.updated_at = item.created_at
    return store.insert(db, item)


def _check_not_started(item: WorkItem, action: str) -> None:
    if item.run_ids:
        raise WorkItemError(f"{item.id} has started; only a pending item can be {action}")


def edit(db: Database, item: WorkItem, **fields: Any) -> WorkItem:
    """Change a work item that hasn't started. Clears a refused auto start's reason."""
    unknown = sorted(set(fields) - EDITABLE)
    if unknown:
        raise ValueError(f"Can't edit {', '.join(unknown)} on a work item")
    _check_not_started(item, "edited")
    data = {**item.model_dump(), **fields, "start_error": None, "updated_at": utcnow()}
    edited = _validated(data)
    store.update(db, edited)
    return edited


def delete(db: Database, item: WorkItem) -> None:
    _check_not_started(item, "deleted")
    db.execute("DELETE FROM work_items WHERE id = ?", (item.id,))


def _save(db: Database, item: WorkItem) -> WorkItem:
    item.updated_at = utcnow()
    store.update(db, item)
    return item


# ------------------------------------------------------------------ actions


def _repo(db: Database, item: WorkItem) -> Repo:
    repo = store.get(db, Repo, item.repo_id)
    if repo is None:
        raise WorkItemError(f"{item.id}'s repo is gone")
    return repo


def _engine(item: WorkItem, repo_settings: RepoSettings) -> str | None:
    """The item's engine, else the repo's default; ``auto`` is the server default."""
    name = item.engine if item.engine != "auto" else repo_settings.default_engine
    return None if name in ("", "auto") else name


def _repo_inputs(definition: Workflow, repo_settings: RepoSettings) -> dict[str, Any]:
    """The inputs a run of ``definition`` takes from the repo's settings."""
    inputs: dict[str, Any] = {}
    if "test_command" in definition.inputs:
        if not repo_settings.test_command:
            raise WorkItemError(NO_TEST_COMMAND)
        inputs["test_command"] = repo_settings.test_command
    if "allowed_tools" in definition.inputs and repo_settings.allowed_tools:
        inputs["allowed_tools"] = repo_settings.allowed_tools
    return inputs


async def start(server: Host, item: WorkItem, *, by: str) -> WorkItem:
    """Start the item's workflow (``automated`` for a feature, ``bugfix`` for a bug) on a new
    feature. A refusal (``PreflightError``, ``RunError``, ``WorkItemError``) changes nothing."""
    if item.run_ids:
        raise WorkItemError(f"{item.id} has already started")
    db = server.db
    repo = _repo(db, item)
    repo_settings = settings.repo_settings(db, repo.id)
    if item.type == "bug" and not repo_settings.test_command:
        raise WorkItemError(NO_TEST_COMMAND)
    loaded = loader.resolve(item.workflow, Path(repo.path))
    definition = loaded.definition
    given = {k: v for k, v in item.inputs.items() if k in definition.inputs}
    given.update(_repo_inputs(definition, repo_settings))
    inputs = clarity.build_inputs(definition, item.spec, given)
    runner = server.runner()
    run = runner.create_run(
        repo, loaded, inputs, started_by=by, engine=_engine(item, repo_settings)
    )
    item.feature_id = run.feature_id
    item.run_ids = [*item.run_ids, run.id]
    item.start_error = None
    _save(db, item)
    await server.launch(runner, run.id)
    return item


def _latest(db: Database, item: WorkItem) -> Run:
    run = status.latest_run(db, item)
    if run is None:
        raise WorkItemError(f"{item.id} hasn't started")
    return run


def pause(server: Host, item: WorkItem, by: str) -> WorkItem:
    """Pause the item's run at the end of the step it is in."""
    run = _latest(server.db, item)
    if run.status not in (RunStatus.CREATED, RunStatus.RUNNING):
        raise WorkItemError(f"{item.id}'s run is {run.status.value}; only a started item pauses")
    server.runner().request_pause(run.id, by)
    return item


async def resume(server: Host, item: WorkItem, by: str) -> WorkItem:
    """Continue a run a person paused, from its next step."""
    run = _latest(server.db, item)
    if run.status is not RunStatus.PAUSED or status.paused_by(server.home, run) is None:
        raise WorkItemError(f"{item.id} isn't paused by a person; only a paused item resumes")
    await _continue(server, run.id, by)
    return item


async def _continue(server: Host, run_id: str, by: str) -> None:
    await server.settle(run_id)  # its task may not have returned yet
    runner = server.runner()
    runner.prepare_resume(run_id, by=by)
    await server.launch(runner, run_id)


async def retry(server: Host, item: WorkItem, by: str) -> WorkItem:
    """Buggy: a new run of the retry workflow (fresh fix-and-test rounds) on the item's
    feature. Failed for any other reason: resume the failed run from the failed step."""
    db = server.db
    found = status.derive(db, server.home, item)
    run = found.run
    if found.status == "buggy" and run is not None:
        await _retry_run(server, item, run, by)
        return item
    if found.status == "needs_attention" and run is not None and run.status is RunStatus.FAILED:
        await _continue(server, run.id, by)
        return item
    raise WorkItemError(
        f"{item.id} is {found.status}; only a buggy item or one whose run failed can be retried"
    )


async def _retry_run(server: Host, item: WorkItem, failed: Run, by: str) -> None:
    db = server.db
    repo = _repo(db, item)
    feature = store.get(db, Feature, failed.feature_id) if failed.feature_id else None
    if feature is None:
        raise WorkItemError(f"{item.id}'s feature is gone")
    repo_settings = settings.repo_settings(db, repo.id)
    loaded = loader.resolve(item.retry_workflow, Path(repo.path))
    inputs = _repo_inputs(loaded.definition, repo_settings)
    await server.settle(failed.id)  # its task may still hold the feature lock
    runner = server.runner()
    run = runner.create_run(
        repo,
        loaded,
        inputs,
        feature=feature.name,
        started_by=by,
        engine=_engine(item, repo_settings),
    )
    item.run_ids = [*item.run_ids, run.id]
    _save(db, item)
    await server.launch(runner, run.id)


def abort(server: Host, item: WorkItem, by: str, reason: str) -> WorkItem:
    """Abort the item's run; the item shows who aborted it and why."""
    if not reason or not reason.strip():
        raise ValueError("Aborting needs a reason")
    run = _latest(server.db, item)
    if run.status in (RunStatus.COMPLETED, RunStatus.ABORTED):
        raise WorkItemError(f"{item.id}'s run is {run.status.value}; nothing to abort")
    server.runner().request_abort(run.id)
    item.abort_reason = reason.strip()
    item.aborted_by = by
    return _save(server.db, item)


# --------------------------------------------------------------------- view


def _progress(db: Database, home: Home, run: Run) -> dict[str, int] | None:
    """Step n of N, counting the top-level steps of the run's workflow."""
    files = RunFiles(home.run_dir(run.id))
    if not files.definition.exists():
        return None
    definition = loader.parse_workflow(files.definition.read_text(), str(files.definition))
    ids = {step.id for step in definition.steps}
    total = len(definition.steps)
    if run.status is RunStatus.COMPLETED:
        return {"step": total, "of": total}
    done = {
        row.step_id
        for row in store.select(
            db,
            StepExec,
            "run_id = ? AND parent_exec_id IS NULL AND status IN (?, ?)",
            (run.id, ExecStatus.COMPLETED.value, ExecStatus.SKIPPED.value),
        )
        if row.step_id in ids
    }
    return {"step": min(len(done) + 1, total), "of": total}


def view(db: Database, home: Home, item: WorkItem) -> dict[str, Any]:
    """The item as the API shows it: its fields, status, branch, progress, cost and diff."""
    found = status.derive(db, home, item)
    run = found.run
    feature = store.get(db, Feature, item.feature_id) if item.feature_id else None
    totals = [aggregate.grand_total(db, run_id=run_id) for run_id in item.run_ids]
    extra = {"scores": samples.scores(item.id)} if found.status == "completed" else {}
    return {
        **item.model_dump(mode="json"),
        "key": item.id,
        "label": item.label,
        "workflow": item.workflow,
        "status": found.status,
        "reason": found.reason,
        "waiting_for": found.waiting_for,
        "run_id": item.latest_run_id,
        "branch": feature.branch if feature else None,
        "current_step": run.current_step_id if run else None,
        "progress": _progress(db, home, run) if run else None,
        "cost_usd": float(sum(t.cost_usd for t in totals)),
        "diff": {
            "files": sum(t.files_changed for t in totals),
            "added": sum(t.lines_added for t in totals),
            "removed": sum(t.lines_removed for t in totals),
        },
        **extra,
    }
