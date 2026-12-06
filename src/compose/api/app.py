"""The compose HTTP API (``compose serve``). (No postponed annotations: FastAPI reads them.)

Runs started here execute as background tasks in the server process, on the same runner
and store as the CLI: a run started by either is visible and resumable from the other.
Gates never block: a run without a decision pauses and waits for
``POST /runs/{id}/gates/{step}`` or ``POST /runs/{id}/resume``.
"""

import asyncio
import logging
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager, suppress
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator

from compose import __version__
from compose.access import audit
from compose.access.models import AuditEntry
from compose.access.oidc import OidcError, TokenVerifier
from compose.access.principal import Action, Forbidden, Principal, can, require
from compose.api import events as run_events
from compose.api import (
    gates,
    routes_access,
    routes_audit,
    routes_dashboard,
    routes_documents,
    routes_foundation,
    routes_session,
    routes_work_items,
)
from compose.api.deps import P, S, current_principal, speaker
from compose.clarity import design
from compose.clarity import service as clarity
from compose.clarity import sessions as brainstorm_sessions
from compose.clarity.preflight import PreflightError
from compose.core import locks, store
from compose.core.config import Config, ConfigError, load_config
from compose.core.db import Database, open_database, utcnow
from compose.core.home import Home, ensure_home
from compose.core.locks import LockHeld
from compose.core.models import Feature, Repo, Run, RunStatus, StepExec
from compose.engines.registry import EngineError, EngineRegistry, default_registry
from compose.repos import features, git, registry
from compose.repos.features import FeatureError
from compose.repos.git import GitError
from compose.repos.registry import RepoError
from compose.repos.worktrees import WorktreeError
from compose.runner.errors import InputError, RunError
from compose.runner.recovery import recover_stale_runs
from compose.runner.runner import Runner
from compose.runner.state import RunFiles, TransitionError
from compose.session.mapper import SessionSink
from compose.tracking import records, views
from compose.workflows import loader
from compose.workflows.loader import WorkflowError
from compose.workitems import service as work_items
from compose.workitems.scheduler import Scheduler, fail_unlaunched_runs
from compose.workitems.service import REPO_OWNED_INPUTS, WorkItemError

log = logging.getLogger("compose.api")
RunStatusName = Literal["created", "running", "paused", "completed", "failed", "aborted"]
GroupByName = Literal["step", "run", "feature", "repo", "day", "user"]
NONE_WAITING = "No brainstorm is waiting for a message"
TALK = "talk"  # the brainstorm workflow's conversation step
SETTLE_SECONDS = 5.0  # how long to wait for a run's task that has paused to return
SETTLE_POLL_SECONDS = 0.02  # how often settle looks again


# ------------------------------------------------------------------ bodies


class AddRepo(BaseModel):
    path: str | None = Field(None, description="Local path of a git checkout.")
    url: str | None = Field(None, description="Git URL to clone into the compose home.")
    name: str | None = Field(None, description="Short name (default: from the path or URL).")


class StartRun(BaseModel):
    workflow: str | None = Field(
        None,
        description="Workflow id (repo or built-in), or a file path; default: the configured "
        "default workflow (automated).",
    )
    feature: str | None = Field(None, description="Existing feature (NNN-name); default new.")
    inputs: dict[str, Any] = Field(default_factory=dict)


class ResumeRun(BaseModel):
    inputs: dict[str, Any] = Field(default_factory=dict)
    choice: str | None = Field(None, description="Decision for the gate the run waits at.")


class GateDecision(BaseModel):
    choice: str


class AbortRun(BaseModel):
    reason: str | None = Field(
        None, description="Why; required for a work item's run, and shown on the item."
    )


ClarityMode = Literal["mixed", "auto"]
DEFAULT_CLARITY_MODE: ClarityMode = "mixed"


def _no_interactive(value: Any) -> Any:
    if value == "interactive":
        raise ValueError(
            "interactive mode needs a person in a Claude Code session"
            " (compose clarity --mode interactive); use mixed or auto"
        )
    return value


class StartClarity(BaseModel):
    sources: list[str] = Field(
        default_factory=list, description="Paths or URLs to draft from, passed to /clarity."
    )
    mode: ClarityMode = Field(
        DEFAULT_CLARITY_MODE,
        description="mixed pauses for answers; auto only drafts. No interactive here.",
    )

    no_interactive = field_validator("mode", mode="before")(_no_interactive)


def _not_blank(value: str | None) -> str | None:
    if value is not None and not value.strip():
        raise ValueError("can't be blank")
    return value


class StartBrainstorm(BaseModel):
    model_config = ConfigDict(extra="forbid")  # no mode: interactive needs a terminal

    sources: list[str] = Field(
        default_factory=list,
        description="Paths or URLs to start from, passed to /clarity-brainstorm. No"
        " interactive mode here: a person in a Claude Code session uses"
        " compose brainstorm --mode interactive.",
    )
    message: str | None = Field(
        None,
        description="A new brainstorm's opening message, sent with the skill on turn 1; for a"
        " paused or failed one, the person's next message.",
    )
    by: str | None = Field(
        None,
        description="Who says the message (default: the git user). For a new brainstorm, who"
        " starts it: the opening message and the run are credited to them.",
    )
    then_clarity: bool = Field(
        False,
        description="A new brainstorm only: once its design summary is approved (the run"
        " completes), the server starts a clarity run, as POST /repos/{repo}/clarity would.",
    )
    clarity_mode: ClarityMode = Field(
        DEFAULT_CLARITY_MODE, description="The mode of that clarity run (mixed or auto)."
    )

    not_blank = field_validator("message", "by")(_not_blank)
    no_interactive = field_validator("clarity_mode", mode="before")(_no_interactive)


class ResetBrainstorm(BaseModel):
    model_config = ConfigDict(extra="forbid")

    then_clarity: bool = Field(
        False,
        description="Ignored: a reset starts no run. Kept so older clients are not refused;"
        " pass then_clarity when starting the next brainstorm instead.",
    )


class RestoreBrainstorm(BaseModel):
    model_config = ConfigDict(extra="forbid")

    run_id: str = Field(min_length=1, description="Terminal brainstorm run to continue from.")


class BrainstormMessage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=1, description="The person's next message.")
    by: str = Field(min_length=1, description="Who says it.")

    not_blank = field_validator("message", "by")(_not_blank)


class Answers(BaseModel):
    answers: dict[str, str] = Field(description="Question id to answer.")
    by: str = Field(min_length=1, description="Who answers (an approval's approver).")
    resume: bool = Field(
        True, description="Resume the paused clarity run when nothing it asked is pending."
    )


class StartBuild(BaseModel):
    spec: str = Field(min_length=1, description="What to build: the feature, in a sentence.")
    workflow: str | None = Field(
        None, description="Workflow id or file path; default: the configured default workflow."
    )
    feature: str | None = Field(None, description="Existing feature (NNN-name); default new.")
    inputs: dict[str, Any] = Field(default_factory=dict)


# ----------------------------------------------------------------- errors


def _status_for(exc: Exception) -> int:
    message = str(exc)
    if isinstance(exc, PreflightError):
        return 409
    if isinstance(exc, views.ViewError) or message.startswith("No "):
        return 404
    if isinstance(exc, LockHeld) or "already has an active run" in message:
        return 409
    if isinstance(exc, InputError | WorkflowError | EngineError):
        return 422
    if isinstance(exc, RunError | TransitionError | WorkItemError):
        return 409
    return 400


EXPECTED: tuple[type[Exception], ...] = (
    PreflightError,
    views.ViewError,
    RunError,
    TransitionError,
    LockHeld,
    RepoError,
    FeatureError,
    GitError,
    WorktreeError,
    WorkflowError,
    EngineError,
    ConfigError,
    WorkItemError,
)


# ------------------------------------------------------------------ state


class Server:
    """What the routes share: the store, the engines and the runs executing here."""

    def __init__(
        self,
        home: Home,
        db: Database,
        engines: EngineRegistry,
        config: Config,
        verifier: TokenVerifier | None = None,
    ):
        self.home = home
        self.db = db
        self.engines = engines
        self.config = config
        self.verifier = verifier  # people sign in when set; see compose.api.deps
        self.tasks: dict[str, asyncio.Task[None]] = {}
        self.scheduler = Scheduler(self)  # started by the app's lifespan

    def runner(self) -> Runner:
        return Runner(
            self.db,
            self.home,
            engines=self.engines,
            config=self.config,
            on_event=SessionSink(self.db, self.home),
        )

    async def launch(
        self, runner: Runner, run_id: str, *, repo_lock: locks.Lock | None = None
    ) -> None:
        """Execute a run in the background. Returns once it holds its repo or feature lock."""
        task = asyncio.create_task(
            self._execute(runner, run_id, repo_lock=repo_lock), name=f"run {run_id}"
        )
        self.tasks[run_id] = task
        task.add_done_callback(lambda _: self._forget(run_id, task))
        await asyncio.sleep(0)  # let it take the feature lock before we answer

    def _forget(self, run_id: str, task: asyncio.Task[None]) -> None:
        if self.tasks.get(run_id) is task:  # not a later task for the same run
            del self.tasks[run_id]

    def busy(self, run_id: str) -> bool:
        """Whether a task executing the run here hasn't returned yet."""
        task = self.tasks.get(run_id)
        return task is not None and not task.done()

    async def settle(self, run_id: str) -> None:
        """Wait (briefly) for a task whose run has stopped running, paused or failed, but
        that hasn't returned yet. Stops as soon as the run is running again or another task
        has taken it (the caller then refuses), so it never waits out a turn."""
        task = self.tasks.get(run_id)
        deadline = asyncio.get_running_loop().time() + SETTLE_SECONDS
        while task is not None and not task.done() and self.tasks.get(run_id) is task:
            run = store.get(self.db, Run, run_id)
            if run is None or run.status in (RunStatus.CREATED, RunStatus.RUNNING):
                return
            left = deadline - asyncio.get_running_loop().time()
            if left <= 0:
                return
            await asyncio.wait({task}, timeout=min(SETTLE_POLL_SECONDS, left))

    async def _execute(
        self, runner: Runner, run_id: str, *, repo_lock: locks.Lock | None = None
    ) -> None:
        try:
            await runner.execute(run_id, repo_lock=repo_lock)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # the run could not start; record why
            log.exception("run %s did not start", run_id)
            run = store.get(self.db, Run, run_id)
            if run is not None and run.status is RunStatus.CREATED:
                run.status = RunStatus.FAILED
                run.error = f"could not start: {exc}"
                run.ended_at = utcnow()
                store.update(self.db, run)
        else:
            await self._then_clarity(run_id)
        finally:
            if repo_lock is not None:
                repo_lock.release()
            self.scheduler.wake()  # a slot may have freed up

    async def _then_clarity(self, run_id: str) -> None:
        """A brainstorm started with ``then_clarity`` that has completed (its summary was
        approved) starts a clarity run. A refusal is logged and audited, never raised."""
        run = store.get(self.db, Run, run_id)
        if (
            run is None
            or run.workflow_id != clarity.BRAINSTORM
            or run.parent_run_id is not None
            or run.status is not RunStatus.COMPLETED
            or run.inputs.get("then_clarity") is not True
        ):
            return
        repo = store.get(self.db, Repo, run.repo_id)
        if repo is None:
            return
        actor_id, actor_name, by = _brainstorm_approver(self.db, run)
        mode = run.inputs.get("clarity_mode") or DEFAULT_CLARITY_MODE
        detail: dict[str, Any] = {"mode": mode, "after_brainstorm": run.id}
        try:
            runner, started = start_clarity_run(self, repo, [], mode, by)
            await self.launch(runner, started.id)
        except Exception as exc:
            log.warning("clarity after brainstorm %s did not start: %s", run.id, exc)
            audit.record(
                self.db, actor_id=actor_id, actor_name=actor_name,
                action="start_clarity_refused", repo_id=repo.id, run_id=run.id,
                detail={**detail, "error": str(exc)},
            )  # fmt: skip
            return
        audit.record(
            self.db, actor_id=actor_id, actor_name=actor_name, action="start_clarity",
            repo_id=repo.id, run_id=started.id, detail=detail,
        )  # fmt: skip

    async def shutdown(self) -> None:
        """Stop the scheduler, then the runs executing here; they are marked failed and can
        be resumed."""
        await self.scheduler.stop()
        tasks = list(self.tasks.values())
        for task in tasks:
            task.cancel()
        for task in tasks:
            with suppress(asyncio.CancelledError, Exception):
                await task
        _recover(self.db, self.home)


def _brainstorm_approver(db: Database, run: Run) -> tuple[str, str, str | None]:
    """Who approved a completed brainstorm, as (actor id, actor name, speaker): whoever made
    its last audited change (the approving message, else its start)."""
    entries = store.select(
        db,
        AuditEntry,
        "run_id = ? AND action IN (?, ?) AND result = ?",
        (run.id, "brainstorm_message", "start_brainstorm", "ok"),
        "id DESC",
    )
    if not entries:
        name = run.started_by or "compose"
        return name, name, run.started_by
    last = entries[0]  # newest first
    by = last.detail.get("by") if last.action == "brainstorm_message" else None
    return last.actor_id, last.actor_name, by or run.started_by


def start_clarity_run(
    server: Server, repo: Repo, sources: list[str], mode: str, started_by: str | None
) -> tuple[Runner, Run]:
    """Create a clarity run for ``repo`` (not launched yet). Notes on its sources go first in
    the runner's ``last_warnings``."""
    runner = server.runner()
    given, notes = clarity.clarity_sources(
        server.home, repo, server.config.clarity.branch, list(sources)
    )
    inputs = {"sources": " ".join(given), "mode": mode}
    run = runner.create_run(repo, "clarity", inputs, started_by=started_by)
    runner.last_warnings = [*notes, *runner.last_warnings]
    return runner, run


def _recover(db: Database, home: Home) -> int:
    """Fail the runs no process executes any more: running ones whose process died, and work
    item runs created but never launched (no task here executes runs yet, or any more)."""
    return len(recover_stale_runs(db, home)) + len(fail_unlaunched_runs(db, home))


def _verifier(config: Config) -> TokenVerifier | None:
    auth = config.auth
    if not auth.issuer:
        return None
    return TokenVerifier(auth.issuer, auth.client_ids, groups_claim=auth.groups_claim)


def _cors_origins(home: Home | None) -> list[str]:
    """``server.cors_origins``, read when the app is built (middleware can't change later)."""
    if home is None:
        return []
    try:
        return load_config(home).server.cors_origins
    except ConfigError:
        return []  # the server refuses to start with it anyway


def create_app(
    home: Home | None = None,
    *,
    engines: Callable[[], EngineRegistry] | EngineRegistry | None = None,
    verifier: TokenVerifier | None = None,
    sample_data: bool | None = None,
) -> FastAPI:
    """Build the API. ``engines`` replaces the default engine registry (tests); ``verifier``
    replaces the token verifier built from ``auth.issuer`` (tests); ``sample_data``, when
    given, replaces ``server.sample_data`` (``compose serve --sample-data``)."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        resolved_home = home or ensure_home()
        db = open_database(resolved_home)
        registry_ = engines() if callable(engines) else engines or default_registry()
        config = load_config(resolved_home)
        if sample_data is not None:
            config.server.sample_data = sample_data
        server = Server(resolved_home, db, registry_, config, verifier or _verifier(config))
        recovered = _recover(db, resolved_home)
        if recovered:
            log.warning("marked %d interrupted run(s) failed", recovered)
        app.state.server = server
        server.scheduler.start()
        try:
            yield
        finally:
            await server.shutdown()
            db.close()

    app = FastAPI(
        title="compose",
        version=__version__,
        description="Spec-driven development workflows with traceability and cost tracking.",
        lifespan=lifespan,
    )

    async def expected_errors(request: Request, exc: Exception) -> JSONResponse:
        body: dict[str, Any] = {"detail": str(exc)}
        if isinstance(exc, PreflightError):
            body["problems"] = [{"message": p.message, "fix": p.fix} for p in exc.problems]
        return JSONResponse(body, status_code=_status_for(exc))

    for error in EXPECTED:
        app.add_exception_handler(error, expected_errors)

    async def forbidden(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=403)

    async def refused_token(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse({"detail": f"invalid token: {exc}"}, status_code=401)

    app.add_exception_handler(Forbidden, forbidden)
    app.add_exception_handler(OidcError, refused_token)

    origins = _cors_origins(home)
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_methods=["*"],
            allow_headers=["*"],
            # the audit CSV's next page and file name, read by web clients
            expose_headers=["X-Next-Before", "Content-Disposition"],
        )

    auth = [Depends(current_principal)]  # read routes: anyone signed in
    app.include_router(routes_access.router)
    app.include_router(routes_work_items.router)
    app.include_router(routes_dashboard.router)
    app.include_router(routes_foundation.router)
    app.include_router(routes_session.router)
    app.include_router(routes_audit.router)
    app.include_router(routes_documents.router)

    def done(
        server: Server,
        p: Principal,
        action: str,
        repo: Repo | None = None,
        run_id: str | None = None,
        **detail: Any,
    ) -> None:
        """The audit row for a change made through the API (on a work item's run, the
        item's too)."""
        item = work_items.for_run(server.db, run_id) if run_id is not None else None
        audit.record(
            server.db,
            actor_id=p.id,
            actor_name=p.name,
            action=action,
            repo_id=repo.id if repo is not None else None,
            work_item_id=item.id if item is not None else None,
            run_id=run_id,
            detail=detail,
        )

    def owned_inputs(
        server: Server, p: Principal, repo: Repo | None, inputs: dict[str, Any]
    ) -> None:
        """Inputs a repo's settings own (its test command, the tools an agent may use) need
        the role that changes those settings."""
        if REPO_OWNED_INPUTS & set(inputs):
            require(server.db, p, Action.REPO_SETTINGS, repo)

    def run_repo(server: Server, run_id: str) -> tuple[Run, Repo | None]:
        """The run (404 when unknown) and the repo it belongs to."""
        run = views.get_run(server.db, run_id)
        return run, store.get(server.db, Repo, run.repo_id)

    # ------------------------------------------------------------ health

    @app.get("/health", tags=["server"])
    def health(server: S) -> dict[str, Any]:
        """Liveness, version and how many runs execute in this server."""
        return {"status": "ok", "version": __version__, "active_runs": sorted(server.tasks)}

    # ------------------------------------------------------------- repos

    def repo_json(repo: Any) -> dict[str, Any]:
        data: dict[str, Any] = repo.model_dump(mode="json")
        return data

    @app.get("/repos", tags=["repos"], dependencies=auth)
    def list_repos(server: S) -> list[dict[str, Any]]:
        return [repo_json(r) for r in registry.list_repos(server.db)]

    @app.post("/repos", tags=["repos"], dependencies=auth, status_code=201)
    def add_repo(body: AddRepo, server: S, p: P) -> dict[str, Any]:
        """Register a local checkout (``path``) or clone a git ``url``. Admin."""
        require(server.db, p, Action.ADMIN, None)
        if bool(body.path) == bool(body.url):
            raise HTTPException(422, "give exactly one of path or url")
        source = body.url if body.url else str(body.path)
        if body.url and not registry.is_url(body.url):
            raise HTTPException(422, f"{body.url!r} is not a git URL")
        added = registry.add_repo(server.db, server.home, source, name=body.name)
        done(server, p, "add_repo", added, source=source)
        return repo_json(added)

    @app.get("/repos/{repo}", tags=["repos"], dependencies=auth)
    def get_repo(repo: str, server: S) -> dict[str, Any]:
        return repo_json(registry.get_repo(server.db, repo))

    @app.delete("/repos/{repo}", tags=["repos"], dependencies=auth)
    def remove_repo(
        repo: str, server: S, p: P, force: bool = False, delete_clone: bool = False
    ) -> dict[str, Any]:
        """Unregister a repo (``force`` when it has run history). Admin."""
        require(server.db, p, Action.ADMIN, None)
        removed = registry.remove_repo(
            server.db, server.home, repo, force=force, delete_clone=delete_clone
        )
        done(server, p, "remove_repo", removed, name=removed.name, delete_clone=delete_clone)
        return {"removed": removed.name}

    # --------------------------------------------------------- workflows

    def workflow_list(root: Path | None) -> list[dict[str, Any]]:
        out = []
        for item in loader.list_workflows(root):
            meta = item.workflow.definition.workflow if item.workflow else None
            work_item = (
                item.workflow is not None
                and not item.shadowed
                and work_items.is_work_item_workflow(item.workflow.definition)
            )
            out.append(
                {
                    "id": item.id,
                    "source": item.source,
                    "shadowed": item.shadowed,
                    "name": meta.name if meta else None,
                    "version": meta.version if meta else None,
                    "description": meta.description if meta else None,
                    "error": item.error,
                    "work_item": work_item,
                }
            )
        return out

    def workflow_detail(workflow_id: str, root: Path | None) -> dict[str, Any]:
        if "/" in workflow_id or workflow_id.startswith("."):
            raise HTTPException(422, "use a workflow id")
        loaded = loader.resolve(workflow_id, root)
        return {
            "id": loaded.id,
            "source": loaded.source,
            "definition": loaded.definition.model_dump(mode="json", by_alias=True),
            "effective_hooks": loader.effective_hooks(loaded.definition),
        }

    @app.get("/workflows", tags=["workflows"], dependencies=auth)
    def list_server_workflows(server: S) -> list[dict[str, Any]]:
        """The server's workflows, shared by every project: built-in and installed in
        ``$COMPOSE_HOME/workflows``. ``work_item``: whether a work item can run it."""
        return workflow_list(None)

    @app.get("/workflows/{workflow_id}", tags=["workflows"], dependencies=auth)
    def get_server_workflow(workflow_id: str, server: S) -> dict[str, Any]:
        """A server workflow's definition, with the hooks that will run (built-ins included)."""
        return workflow_detail(workflow_id, None)

    @app.get("/repos/{repo}/workflows", tags=["workflows"], dependencies=auth)
    def list_workflows(repo: str, server: S) -> list[dict[str, Any]]:
        """Every workflow the repo can run: the server's plus the repo's own
        (``.compose/workflows``, which shadow a server one with the same id); ``work_item``:
        whether a work item can run it (it takes a spec and isn't a foundation or ``-retry``
        workflow). A shadowed one never runs, so it isn't."""
        return workflow_list(Path(registry.get_repo(server.db, repo).path))

    @app.get("/repos/{repo}/workflows/{workflow_id}", tags=["workflows"], dependencies=auth)
    def get_workflow(repo: str, workflow_id: str, server: S) -> dict[str, Any]:
        """A workflow's definition, with the hooks that will run (built-ins included)."""
        return workflow_detail(workflow_id, Path(registry.get_repo(server.db, repo).path))

    # ---------------------------------------------------------- features

    @app.get("/repos/{repo}/features", tags=["features"], dependencies=auth)
    def list_features(repo: str, server: S) -> list[dict[str, Any]]:
        """Features from the repo's branches and specs folders, with their run counts."""
        found = registry.get_repo(server.db, repo)
        counts = dict(
            server.db.execute(
                "SELECT f.name, COUNT(r.id) FROM features f"
                " LEFT JOIN runs r ON r.feature_id = f.id AND r.parent_run_id IS NULL"
                " WHERE f.repo_id = ? GROUP BY f.name",
                (found.id,),
            ).fetchall()
        )
        names = {f.name: f for f in features.list_features(Path(found.path))}
        out = []
        for name in sorted(set(names) | set(counts)):
            summary = names.get(name)
            out.append(
                {
                    "name": name,
                    "has_branch": bool(summary and summary.has_branch),
                    "has_specs_folder": bool(summary and summary.has_dir),
                    "runs": counts.get(name, 0),
                }
            )
        return out

    @app.get("/repos/{repo}/features/{feature}", tags=["features"], dependencies=auth)
    def get_feature(repo: str, feature: str, server: S) -> dict[str, Any]:
        """A feature's paths, which spec files exist, its worktree, runs and totals."""
        found = registry.get_repo(server.db, repo)
        root = Path(found.path)
        paths = features.feature_paths(root, feature)
        rows = store.select(server.db, Feature, "repo_id = ? AND name = ?", (found.id, feature))
        record = rows[0] if rows else None
        if record is None and not git.branch_exists(root, feature):
            raise views.ViewError(f"No feature {feature!r} in repo {found.name!r}")
        worktree = Path(record.worktree_path) if record and record.worktree_path else None
        base = worktree if worktree and worktree.exists() else root
        files_dir = base / paths.feature_dir.relative_to(root)
        return {
            **paths.to_json(),
            "branch_exists": git.branch_exists(root, feature),
            "worktree": str(worktree) if worktree else None,
            "files": {
                name: (files_dir / f"{name}.md").exists() for name in ("spec", "plan", "tasks")
            },
            "runs": (
                views.list_runs(server.db, repo=found, feature=record, limit=None) if record else []
            ),
            "totals": (
                views.cost(server.db, "feature", repo=found, feature=record)["total"]
                if record
                else None
            ),
        }

    # -------------------------------------------------------------- runs

    async def started(
        server: Server, runner: Runner, run_id: str, *, repo_lock: locks.Lock | None = None
    ) -> dict[str, Any]:
        """Launch a created run; its brief, with the pre-run check's warnings."""
        warnings = runner.last_warnings
        await server.launch(runner, run_id, repo_lock=repo_lock)
        current = views.get_run(server.db, run_id)
        return {
            **views.run_brief(server.db, current, server.home),
            "run_id": run_id,
            "warnings": warnings,
        }

    @app.post("/repos/{repo}/runs", tags=["runs"], dependencies=auth, status_code=202)
    async def start_run(repo: str, body: StartRun, server: S, p: P) -> dict[str, Any]:
        """Create a run and start it in the background. 409 when the feature is busy or the
        pre-run check refuses (with ``problems``); its ``warnings`` otherwise."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        owned_inputs(server, p, found, body.inputs)
        runner = server.runner()
        run = runner.create_run(
            found, body.workflow, body.inputs, feature=body.feature, started_by=speaker(p, None)
        )
        done(server, p, "start_run", found, run.id, workflow=run.workflow_id)
        return await started(server, runner, run.id)

    @app.post("/repos/{repo}/builds", tags=["runs"], dependencies=auth, status_code=202)
    async def start_build(repo: str, body: StartBuild, server: S, p: P) -> dict[str, Any]:
        """Build a feature: the default workflow with ``spec`` as its description, after the
        pre-run check (409 with ``problems`` when it refuses; ``warnings`` otherwise)."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        owned_inputs(server, p, found, body.inputs)
        runner = server.runner()
        loaded = loader.resolve(body.workflow or server.config.defaults.workflow, Path(found.path))
        inputs = clarity.build_inputs(loaded.definition, body.spec, body.inputs)
        run = runner.create_run(
            found, loaded, inputs, feature=body.feature, started_by=speaker(p, None)
        )
        done(server, p, "start_build", found, run.id, workflow=run.workflow_id)
        return await started(server, runner, run.id)

    @app.get("/runs", tags=["runs"], dependencies=auth)
    def list_runs(
        server: S,
        repo: str | None = None,
        feature: str | None = None,
        status: RunStatusName | None = None,
        since: datetime | None = None,
        limit: Annotated[int, Query(ge=0, le=1000)] = 50,
    ) -> list[dict[str, Any]]:
        """Root runs, newest first. ``feature`` needs ``repo``."""
        found = registry.get_repo(server.db, repo) if repo else None
        feat = None
        if feature is not None:
            if found is None:
                raise HTTPException(422, "feature needs repo")
            feat = views.find_feature(server.db, found, feature)
        return views.list_runs(
            server.db,
            repo=found,
            feature=feat,
            status=RunStatus(status) if status else None,
            since=since,
            limit=limit or None,
        )

    @app.get("/runs/{run_id}", tags=["runs"], dependencies=auth)
    def get_run(run_id: str, server: S) -> dict[str, Any]:
        """Status, current step, the gate it waits at, every step and totals."""
        return views.run_detail(server.db, server.home, run_id)

    @app.get("/runs/{run_id}/steps/{exec_id}", tags=["runs"], dependencies=auth)
    def get_step(run_id: str, exec_id: str, server: S) -> dict[str, Any]:
        """One step execution: totals, hooks (with their own cost and files), files,
        actions."""
        row = store.get(server.db, StepExec, exec_id)
        if row is None or row.run_id not in views.run_tree(server.db, run_id):
            raise views.ViewError(f"No step execution {exec_id!r} in run {run_id}")
        return records.step_record(server.db, RunFiles(server.home.run_dir(row.run_id)), row)

    @app.get("/runs/{run_id}/trace", tags=["runs"], dependencies=auth)
    def get_trace(run_id: str, server: S, step: str | None = None) -> dict[str, Any]:
        """Every action per step, hooks nested."""
        return views.trace(server.db, server.home, run_id, step)

    @app.get("/runs/{run_id}/changes", tags=["runs"], dependencies=auth)
    def get_changes(run_id: str, server: S, step: str | None = None) -> dict[str, Any]:
        """Files and lines changed per step."""
        return views.changes(server.db, server.home, run_id, step)

    @app.get("/runs/{run_id}/events", tags=["runs"], dependencies=auth, response_model=None)
    def get_events(
        run_id: str,
        request: Request,
        server: S,
        after: Annotated[int, Query(ge=0)] = 0,
        limit: Annotated[int, Query(ge=1, le=5000)] = 500,
        stream: bool = False,
        last_event_id: Annotated[str | None, Header()] = None,
    ) -> dict[str, Any] | StreamingResponse:
        """The run's event log. Paged by ``after`` (the last ``seq`` seen); with
        ``stream=true`` a Server-Sent Events stream that ends when the run stops."""
        views.get_run(server.db, run_id)
        log_path = server.home.run_dir(run_id) / "log.jsonl"
        if stream:
            start = int(last_event_id) if last_event_id and last_event_id.isdigit() else after
            return StreamingResponse(
                run_events.stream(
                    server.db, run_id, log_path, start, disconnected=request.is_disconnected
                ),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )
        page = run_events.read(log_path, after, limit)
        return {"run_id": run_id, "events": page, "next": page[-1]["seq"] if page else after}

    @app.post("/runs/{run_id}/resume", tags=["runs"], dependencies=auth, status_code=202)
    async def resume_run(run_id: str, body: ResumeRun, server: S, p: P) -> dict[str, Any]:
        """Continue a paused or failed run, with new inputs or a gate decision (a decision
        needs the Tech lead role, as at ``/gates``)."""
        _, found = run_repo(server, run_id)
        require(server.db, p, Action.WORK if body.choice is None else Action.APPROVE, found)
        owned_inputs(server, p, found, body.inputs)
        inputs = body.inputs
        item = work_items.for_run(server.db, run_id)
        if item is not None:  # a work item's runs take these from the repo's settings
            inputs = work_items.resume_inputs(server.db, item, inputs)
        await server.settle(run_id)  # the task that paused or failed it may not have returned
        runner = server.runner()
        runner.prepare_resume(run_id, inputs, choice=body.choice)
        await server.launch(runner, run_id)
        done(server, p, "resume_run", found, run_id, choice=body.choice)
        return views.run_brief(server.db, views.get_run(server.db, run_id), server.home)

    @app.post("/runs/{run_id}/gates/{step_id}", tags=["runs"], dependencies=auth, status_code=202)
    async def decide_gate(
        run_id: str, step_id: str, body: GateDecision, server: S, p: P
    ) -> dict[str, Any]:
        """Answer the gate the run waits at and resume it. Tech lead."""
        run, found = run_repo(server, run_id)
        require(server.db, p, Action.APPROVE, found)
        await gates.decide(server, run, body.choice, step_id)
        done(server, p, "decide_gate", found, run_id, step_id=step_id, choice=body.choice)
        return views.run_brief(server.db, views.get_run(server.db, run_id), server.home)

    @app.post("/runs/{run_id}/abort", tags=["runs"], dependencies=auth)
    async def abort_run(
        run_id: str, server: S, p: P, body: AbortRun | None = None
    ) -> dict[str, Any]:
        """Abort a run; a running one stops at its next engine event. A work item's run
        needs a `reason` (422 without one), shown on the item with who aborted it."""
        _, found = run_repo(server, run_id)
        require(server.db, p, Action.WORK, found)
        reason = (body.reason or "").strip() if body is not None else ""
        item = work_items.for_run(server.db, run_id)
        if item is not None and not reason:
            raise HTTPException(422, "Aborting a work item's run needs a reason")
        if item is not None and item.latest_run_id == run_id:
            work_items.abort(server, item, speaker(p, None) or p.name, reason)
        else:
            server.runner().request_abort(run_id)
        done(server, p, "abort_run", found, run_id, **({"reason": reason} if reason else {}))
        return views.run_brief(server.db, views.get_run(server.db, run_id), server.home)

    # ----------------------------------------------------------- clarity

    def clarity_branch(server: Server) -> str:
        return server.config.clarity.branch

    @app.post("/repos/{repo}/clarity", tags=["clarity"], dependencies=auth, status_code=202)
    async def start_clarity(repo: str, body: StartClarity, server: S, p: P) -> dict[str, Any]:
        """Start a clarity run (mixed or auto). 409 while another one is active."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        runner, run = start_clarity_run(server, found, body.sources, body.mode, speaker(p, None))
        done(server, p, "start_clarity", found, run.id, mode=body.mode)
        return await started(server, runner, run.id)

    @app.get("/repos/{repo}/clarity", tags=["clarity"], dependencies=auth)
    def clarity_status(repo: str, server: S) -> dict[str, Any]:
        """Documents, verdict and whether it's current, questions, constitution currency and
        whether a build would start. No model call."""
        found = registry.get_repo(server.db, repo)
        return clarity.status(server.db, server.home, found, clarity_branch(server))

    @app.get("/repos/{repo}/clarity/questions", tags=["clarity"], dependencies=auth)
    def clarity_questions(
        repo: str, server: S, include_answered: bool = False
    ) -> list[dict[str, Any]]:
        """The repo's questions, pending only unless answered history is requested."""
        found = registry.get_repo(server.db, repo)
        listed = clarity.question_list(
            server.home, found, clarity_branch(server), include_answered=include_answered
        )
        return [q.model_dump(mode="json") for q in listed]

    @app.post("/repos/{repo}/clarity/answers", tags=["clarity"], dependencies=auth)
    async def clarity_answers(repo: str, body: Answers, server: S, p: P) -> dict[str, Any]:
        """Record answers, all or nothing (422 on any invalid one). Then resume the paused
        clarity run when nothing it asked is pending. Answering an approval needs the Tech
        lead role (and to be its named approver)."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        kinds = {q.id: q.kind for q in clarity.pending(server.home, found, clarity_branch(server))}
        if any(kinds.get(qid) == "approval" for qid in body.answers):
            require(server.db, p, Action.APPROVE, found)
        by = speaker(p, body.by) or body.by
        answered = clarity.answer(
            server.db, server.home, found, clarity_branch(server), body.answers, by
        )
        resumed = None
        if body.resume and answered.resumable is not None:
            runner = server.runner()
            runner.prepare_resume(answered.resumable.id)
            await server.launch(runner, answered.resumable.id)
            resumed = answered.resumable.id
        recorded = [q.id for q in answered.recorded]
        done(server, p, "clarity_answers", found, resumed, questions=recorded, by=by)
        return {"recorded": recorded, "resumed_run": resumed}

    @app.post(
        "/repos/{repo}/clarity/validate", tags=["clarity"], dependencies=auth, status_code=202
    )
    async def clarity_validate(repo: str, server: S, p: P) -> dict[str, Any]:
        """Start a clarity-validate run: records the verdict; on PASS refreshes the
        constitution and merges."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        runner = server.runner()
        run = runner.create_run(found, "clarity-validate", started_by=speaker(p, None))
        done(server, p, "clarity_validate", found, run.id)
        return await started(server, runner, run.id)

    @app.post(
        "/repos/{repo}/clarity/merge",
        tags=["clarity"],
        dependencies=auth,
        response_model=None,
        responses={409: {"description": "Not merged: `pending_reason` says why."}},
    )
    def clarity_merge(repo: str, server: S, p: P) -> dict[str, Any] | JSONResponse:
        """Retry merging a passing clarity branch into the default branch. Tech lead."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.APPROVE, found)
        outcome = clarity.merge(server.db, server.home, found, clarity_branch(server))
        if not outcome.merged:
            reason = outcome.pending_reason
            return JSONResponse(
                {"detail": reason, "merged": False, "pending_reason": reason}, status_code=409
            )
        done(server, p, "clarity_merge", found)
        return {"merged": True}

    # -------------------------------------------------------- brainstorm

    def brainstorm_run(server: Server, found: Repo) -> Run | None:
        """The run holding the foundation lock when it is a brainstorm."""
        held = clarity.foundation_run(server.db, found)
        return held if held is not None and held.workflow_id == clarity.BRAINSTORM else None

    def reserve_brainstorm(server: Server, found: Repo) -> locks.Lock:
        try:
            reservation = locks.acquire(server.db, locks.repo_lock_key(found.id))
        except LockHeld as exc:
            held = clarity.foundation_run(server.db, found)
            detail = (
                clarity.foundation_refusal(found, held.id, held.workflow_id, held.status)
                if held is not None
                else f"Repo {found.name} already has an active foundation run ({exc.info.run_id})"
            )
            raise HTTPException(409, detail) from exc
        reservation.keep_alive()
        held = clarity.foundation_run(server.db, found)
        if held is not None:
            reservation.release()
            raise HTTPException(
                409, clarity.foundation_refusal(found, held.id, held.workflow_id, held.status)
            )
        return reservation

    def latest_brainstorm(server: Server, found: Repo) -> Run | None:
        runs = store.select(
            server.db,
            Run,
            "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
            (found.id, clarity.BRAINSTORM),
            "created_at DESC, id DESC",
        )
        return runs[0] if runs else None

    def archive_current_brainstorm(
        server: Server, found: Repo, workdir: Path, *, current: Run | None = None
    ) -> None:
        run = current or latest_brainstorm(server, found)
        if run is not None:
            brainstorm_sessions.archive_working_summary(server.home.run_dir(run.id), workdir)

    async def claimable(server: Server, found: Repo) -> Run | None:
        """The repo's brainstorm, once a task here that has just paused it has returned.

        Callers decide and launch without awaiting anything after this: a handler runs on
        the event loop, so no other request can act on the run in between (a second one
        then sees the first's task and is refused)."""
        held = brainstorm_run(server, found)
        if held is not None:
            await server.settle(held.id)
        return brainstorm_run(server, found)

    async def send(
        server: Server, run: Run, message: str, by: str | None, can_approve: bool
    ) -> int:
        """Give a paused or failed brainstorm its next message and run it; the turn the
        message starts. A failed one reruns its failed turn first: the message is queued
        for the turn after it. 409 when a task here is still executing it. ``can_approve``:
        whether the speaker may approve the design summary on that turn."""
        if server.busy(run.id):
            raise HTTPException(409, NONE_WAITING)
        runner = server.runner()
        if run.status is RunStatus.FAILED:
            state = RunFiles(server.home.run_dir(run.id)).read_state()
            rerun = int((state.conversations.get(TALK) or {}).get("turn") or 0) + 1
            runner.queue_message(run.id, message, by, can_approve=can_approve)
            runner.prepare_resume(run.id)
            turn = rerun + 1
        else:
            waiting = views.waiting_message(server.home, run)
            if waiting is None:
                raise HTTPException(409, NONE_WAITING)
            runner.prepare_resume(run.id, message=message, by=by, can_approve=can_approve)
            turn = int(waiting.get("turn") or 0) + 1
        await server.launch(runner, run.id)
        return turn

    @app.post(
        "/repos/{repo}/brainstorm",
        tags=["brainstorm"],
        dependencies=auth,
        status_code=202,
        responses={
            409: {
                "description": "Another foundation run is active, the brainstorm is running,"
                " or a message is already queued for it."
            }
        },
    )
    async def start_brainstorm(repo: str, body: StartBrainstorm, server: S, p: P) -> dict[str, Any]:
        """Start a brainstorm, or continue the repo's paused or failed one: a failed one
        reruns its failed turn; ``message`` is then the next turn (a new one's opening).
        409 while another foundation run is active."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        by = speaker(p, body.by)
        current = await claimable(server, found)
        # no await from here until a launch has registered its task
        if current is None:
            reservation = reserve_brainstorm(server, found)
            transferred = False
            try:
                workdir = clarity.workdir(server.home, found, clarity_branch(server), create=True)
                assert workdir is not None
                archive_current_brainstorm(server, found, workdir)
                design.reset_working_summary(workdir)
                runner = server.runner()
                inputs = {
                    "sources": " ".join(body.sources),
                    "opening": body.message or "",
                    "reasoning": "",
                    "then_clarity": body.then_clarity,
                    "clarity_mode": body.clarity_mode,
                }
                run = runner.create_run(
                    found, clarity.BRAINSTORM, inputs, started_by=by, repo_lock=reservation
                )
                extra = {"then_clarity": True, "clarity_mode": body.clarity_mode}
                done(
                    server, p, "start_brainstorm", found, run.id, message=body.message,
                    **(extra if body.then_clarity else {}),
                )  # fmt: skip
                transferred = True
                return await started(server, runner, run.id, repo_lock=reservation)
            finally:
                if not transferred:
                    reservation.release()
        if server.busy(current.id):
            raise HTTPException(409, NONE_WAITING)
        if body.message is not None:
            approves = can(server.db, p, Action.APPROVE, found.id)
            await send(server, current, body.message, by, approves)
        elif current.status is RunStatus.FAILED:
            runner = server.runner()
            runner.prepare_resume(current.id)
            await server.launch(runner, current.id)
        elif views.waiting_message(server.home, current) is None:
            server.runner().prepare_resume(current.id)  # refuses a running one (409)
        # waiting for a message: nothing to run until one is given
        done(server, p, "start_brainstorm", found, current.id, message=body.message)
        now = views.get_run(server.db, current.id)
        return {**views.run_brief(server.db, now, server.home), "run_id": now.id, "warnings": []}

    @app.post(
        "/repos/{repo}/brainstorm/reset",
        tags=["brainstorm"],
        dependencies=auth,
        status_code=202,
        responses={
            409: {"description": "Another foundation run is active for this repo."},
        },
    )
    async def reset_brainstorm(repo: str, body: ResetBrainstorm, server: S, p: P) -> dict[str, Any]:
        """Clear the brainstorm: archive and remove an unapproved working summary, so the
        conversation starts over. No run is started: the next POST /repos/{repo}/brainstorm
        starts the fresh brainstorm, with the person's own opening message. Member; 409
        while another foundation run holds the repo lock."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        previous = latest_brainstorm(server, found)
        if previous is not None:
            # a just-aborted turn's task may still hold the repo lock: let it return first
            await server.settle(previous.id)
        reservation = reserve_brainstorm(server, found)
        try:
            workdir = clarity.workdir(server.home, found, clarity_branch(server), create=True)
            assert workdir is not None
            archive_current_brainstorm(server, found, workdir)
            design.reset_working_summary(workdir)
            done(
                server, p, "reset_brainstorm", found,
                previous.id if previous is not None else None,
            )  # fmt: skip
        finally:
            reservation.release()
        return {"run_id": None, "reset_from": previous.id if previous is not None else None}

    @app.post(
        "/repos/{repo}/brainstorm/restore",
        tags=["brainstorm"],
        dependencies=auth,
        status_code=202,
        responses={
            409: {"description": "Another foundation run is active for this repo."},
        },
    )
    async def restore_brainstorm(
        repo: str, body: RestoreBrainstorm, server: S, p: P
    ) -> dict[str, Any]:
        """Create a linked continuation from a completed or aborted brainstorm."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        source = store.get(server.db, Run, body.run_id)
        if (
            source is None
            or source.repo_id != found.id
            or source.workflow_id != clarity.BRAINSTORM
            or source.parent_run_id is not None
        ):
            raise HTTPException(404, "No such brainstorm run in this repo")
        if source.status not in (RunStatus.COMPLETED, RunStatus.ABORTED):
            raise HTTPException(409, "Only a completed or aborted brainstorm can be restored")

        reservation = reserve_brainstorm(server, found)
        transferred = False
        before: dict[Path, bytes | None] = {}
        continuation: Run | None = None
        try:
            workdir = clarity.workdir(server.home, found, clarity_branch(server), create=True)
            assert workdir is not None
            summary_files = [
                workdir / Path(name) for name in (design.DESIGN_FILE, design.NEXT_FILE)
            ]
            before = {path: path.read_bytes() if path.is_file() else None for path in summary_files}
            archive_current_brainstorm(server, found, workdir)

            runner = server.runner()
            # restored from the app, its approval hands off to clarity like a new one's
            continuation, warnings = runner.create_brainstorm_continuation(
                found, source, repo_lock=reservation, inputs={"then_clarity": True}
            )
            draft_status = brainstorm_sessions.restore_working_summary(
                server.home.run_dir(source.id), workdir
            )
            if draft_status in ("no_draft", "missing_snapshot", "base_mismatch"):
                design.reset_working_summary(workdir)
            if draft_status in ("missing_snapshot", "base_mismatch"):
                warnings.append(
                    "The saved draft could not be restored; the conversation was restored "
                    "without it."
                )
            design.prepare(workdir)
            runner.last_warnings = [*warnings, *runner.last_warnings]
            done(
                server,
                p,
                "restore_brainstorm",
                found,
                continuation.id,
                source_run_id=source.id,
            )
            response = await started(server, runner, continuation.id, repo_lock=reservation)
            transferred = True
            return response
        except BaseException:
            latest = (
                store.get(server.db, Run, continuation.id) if continuation is not None else None
            )
            if latest is not None and (
                latest.status is not RunStatus.CREATED or server.busy(continuation.id)
            ):
                transferred = True
                raise
            for path, content in before.items():
                if content is None:
                    path.unlink(missing_ok=True)
                else:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(content)
            if latest is not None and latest.status is RunStatus.CREATED:
                latest.status = RunStatus.ABORTED
                latest.error = "restore failed before the continuation started"
                latest.ended_at = utcnow()
                store.update(server.db, latest)
                state = RunFiles(server.home.run_dir(continuation.id)).read_state()
                state.status = RunStatus.ABORTED.value
                RunFiles(server.home.run_dir(continuation.id)).write_state(state)
            raise
        finally:
            if not transferred:
                reservation.release()

    @app.get("/repos/{repo}/brainstorm", tags=["brainstorm"], dependencies=auth)
    def brainstorm_status(repo: str, server: S) -> dict[str, Any]:
        """The design summary, the brainstorm in progress (and its turn) and whether clarity
        accounts for the summary. A refused approved-summary Clarity handoff includes its
        reason and mode for a client retry. No model call."""
        found = registry.get_repo(server.db, repo)
        return clarity.brainstorm_status(server.db, server.home, found, clarity_branch(server))

    @app.get("/repos/{repo}/brainstorm/messages", tags=["brainstorm"], dependencies=auth)
    def brainstorm_messages(repo: str, server: S) -> list[dict[str, Any]]:
        """The conversation of the active brainstorm, else the latest one, in the order it
        was said: ``[{turn, from: person|agent|compose, by?, text, at}]`` (compose: a fix
        turn's request). Replies stream through
        ``GET /runs/{run_id}/events?stream=true``."""
        found = registry.get_repo(server.db, repo)
        run = brainstorm_run(server, found)
        if run is None:
            latest = store.select(
                server.db,
                Run,
                "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
                (found.id, clarity.BRAINSTORM),
                "created_at DESC",
            )
            run = latest[0] if latest else None
            if run is not None and clarity.brainstorm_cleared(server.db, found):
                return []  # reset since: the next brainstorm starts with an empty conversation
        return views.conversation_lineage(server.db, server.home, run) if run is not None else []

    @app.post(
        "/repos/{repo}/brainstorm/messages",
        tags=["brainstorm"],
        dependencies=auth,
        status_code=202,
        responses={409: {"description": f"{NONE_WAITING}, or a message is already queued for it."}},
    )
    async def brainstorm_message(
        repo: str, body: BrainstormMessage, server: S, p: P
    ) -> dict[str, Any]:
        """Send the next message to the brainstorm waiting for one: ``turn`` is the turn it
        starts. A failed brainstorm reruns its failed turn first, then takes the message.
        409 when no brainstorm is waiting for a message (none, or it is running). A
        message from someone without the Tech lead role can't approve the design summary."""
        found = registry.get_repo(server.db, repo)
        require(server.db, p, Action.WORK, found)
        approves = can(server.db, p, Action.APPROVE, found.id)
        by = speaker(p, body.by) or body.by
        run = await claimable(server, found)
        # no await from here until send's launch has registered its task
        if run is None or run.status not in (RunStatus.PAUSED, RunStatus.FAILED):
            raise HTTPException(409, NONE_WAITING)
        turn = await send(server, run, body.message, by, approves)
        done(server, p, "brainstorm_message", found, run.id, turn=turn, by=by)
        return {"run_id": run.id, "turn": turn}

    # ------------------------------------------------------------- costs

    @app.get("/costs", tags=["costs"], dependencies=auth)
    def get_costs(
        server: S,
        repo: str | None = None,
        feature: str | None = None,
        run: str | None = None,
        group_by: GroupByName = "run",
        from_: Annotated[datetime | None, Query(alias="from")] = None,
        to: datetime | None = None,
    ) -> dict[str, Any]:
        """Cost, tokens and changes grouped by step, run, feature, repo, day or user."""
        found = registry.get_repo(server.db, repo) if repo else None
        feat = None
        if feature is not None:
            if found is None:
                raise HTTPException(422, "feature needs repo")
            feat = views.find_feature(server.db, found, feature)
        return views.cost(
            server.db, group_by, repo=found, feature=feat, run_id=run, since=from_, until=to
        )

    return app
