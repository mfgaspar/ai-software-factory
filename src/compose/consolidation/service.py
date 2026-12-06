"""What ``compose consolidation`` and the consolidation API routes share: status, questions,
answers, merge, and the input name ``compose build`` fills.

Answers are repo-level: they're written into the questions file in the consolidation worktree,
whether or not a run is paused on them. A repo-scoped run paused at a ``questions`` step
is resumable once none of the questions it asked is pending any more (approvals excepted:
they never hold a run).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from compose.access.models import AuditEntry
from compose.consolidation import (
    branch,
    compat,
    constitution,
    coverage,
    design,
    fingerprint,
    preflight,
    questions,
    summary,
)
from compose.consolidation import verdict as verdicts
from compose.core import locks, store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.repos import git
from compose.runner.errors import InputError, RunError
from compose.runner.state import RunFiles
from compose.tracking import views
from compose.workflows.schema import InputType, Workflow

QUESTIONS_PATH = f"{fingerprint.CONSOLIDATION_DIR}/{questions.QUESTIONS_FILE}"
NOT_HOLDING = frozenset({"approval"})
BRAINSTORMING = "brainstorming"  # the workflow whose failed runs still hold the foundation lock
DRAFT_WARNING = (
    "An unapproved design summary from an unfinished brainstorming session is not used;"
    " finish it with compose brainstorming or remove it"
)


@dataclass(frozen=True)
class Answered:
    recorded: list[questions.Question]
    resumable: Run | None  # the paused consolidation run these answers unblock


def started(repo: Repo, consolidation_branch: str) -> bool:
    """The repo has a consolidation branch, or ``.consolidation/`` on its default branch."""
    root = Path(repo.path)
    if git.branch_exists(root, compat.branch_ref(root, consolidation_branch)):
        return True
    base = branch.default_branch(repo)
    folder = compat.docs_dir_on_ref(root, base)
    proc = git.run_git(root, "ls-tree", "--name-only", base, "--", folder)
    return proc.returncode == 0 and bool(proc.stdout.strip())


def workdir(
    home: Home,
    repo: Repo,
    consolidation_branch: str,
    *,
    create: bool = False,
    locked: bool = False,
) -> Path | None:
    """Where the repo's consolidation documents are worked on: the consolidation worktree.

    Without a consolidation branch that's None, unless ``create`` (the branch is made from the
    default branch). The worktree is never brought up to date here: only runs do that.
    ``locked``: the caller holds the repo lock and no foundation run exists, so what an older
    compose made under the legacy names is renamed first (free once done).
    """
    root = Path(repo.path)
    if locked:
        compat.migrate_repo(root, home.worktrees / repo.name, consolidation_branch, in_use=False)
    if not create and not git.branch_exists(root, compat.branch_ref(root, consolidation_branch)):
        return None
    return branch.ensure_worktree(home, repo, branch=consolidation_branch, update=False)


def migrate(db: Database, home: Home, repo: Repo, consolidation_branch: str) -> bool:
    """Rename what compose made in ``repo`` before Clarity became Fidelity Consolidation
    (:func:`compose.consolidation.compat.migrate_repo`), unless a run is working there: it
    takes the repo lock, and leaves everything as it is while that lock is held (a run is
    executing, from the server or a terminal). A paused or failed foundation run keeps its
    worktree folder until it ends. Returns whether nothing is left to do (and is free once
    it is); a later call tries again."""
    if compat.migrated(Path(repo.path)):
        return True
    try:
        lock = locks.acquire(db, locks.repo_lock_key(repo.id))
    except locks.LockHeld:
        return False
    try:
        return compat.migrate_repo(
            Path(repo.path),
            home.worktrees / repo.name,
            consolidation_branch,
            in_use=foundation_run(db, repo) is not None,
        )
    finally:
        lock.release()


def active_run(db: Database, repo: Repo) -> Run | None:
    """The repo's created, running, or paused repo-scoped root run, if any."""
    rows = store.select(
        db,
        Run,
        "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL AND status IN (?, ?, ?)",
        (repo.id, RunStatus.CREATED.value, RunStatus.RUNNING.value, RunStatus.PAUSED.value),
        "created_at DESC",
    )
    return rows[0] if rows else None


def foundation_run(db: Database, repo: Repo) -> Run | None:
    """The run holding the repo's foundation lock: the active repo-scoped root run, or else
    a failed brainstorming session that no later repo-scoped root run has followed (it is resumed or
    aborted, not left behind)."""
    active = active_run(db, repo)
    if active is not None:
        return active
    rows = store.select(
        db,
        Run,
        "repo_id = ? AND feature_id IS NULL AND parent_run_id IS NULL",
        (repo.id,),
        "created_at DESC",
    )
    newest = rows[0] if rows else None
    if newest is None or newest.workflow_id != BRAINSTORMING:
        return None
    return newest if newest.status is RunStatus.FAILED else None


def foundation_refusal(repo: Repo, run_id: str, workflow_id: str, status: RunStatus) -> str:
    """Why a foundation run can't start while ``run_id`` holds the lock, and the fix."""
    if workflow_id == BRAINSTORMING and status is RunStatus.FAILED:
        return (
            f"Brainstorming {run_id} stopped with an error; continue it with compose brainstorming,"
            f" or compose abort {run_id}"
        )
    return (
        f"Repo {repo.name} already has an active foundation run ({run_id}, {workflow_id});"
        f" answer it, or compose abort {run_id}"
    )


def pending(home: Home, repo: Repo, consolidation_branch: str) -> list[questions.Question]:
    """The repo's pending questions, in the order they're asked."""
    where = workdir(home, repo, consolidation_branch)
    if where is None:
        return []
    return questions.pending(questions.load(where / QUESTIONS_PATH))


def question_list(
    home: Home, repo: Repo, consolidation_branch: str, *, include_answered: bool = False
) -> list[questions.Question]:
    """List pending questions by default, or all non-obsolete questions for history."""
    where = workdir(home, repo, consolidation_branch)
    if where is None:
        return []
    loaded = questions.load(where / QUESTIONS_PATH)
    if include_answered:
        return [question for question in loaded if not question.obsolete]
    return questions.pending(loaded)


def answer(
    db: Database,
    home: Home,
    repo: Repo,
    consolidation_branch: str,
    answers: Mapping[str, str],
    by: str,
) -> Answered:
    """Record ``answers`` (all or nothing) and say which paused run they unblock."""
    if not answers:
        raise InputError("no answers given")
    where = workdir(home, repo, consolidation_branch)
    if where is None or not (where / QUESTIONS_PATH).is_file():
        raise InputError(
            f"Repo {repo.name} has no consolidation questions; start with compose consolidation"
        )
    recorded = questions.record(where / QUESTIONS_PATH, answers, by, datetime.now(UTC))
    return Answered(recorded, resumable(db, home, repo))


def resumable(db: Database, home: Home, repo: Repo) -> Run | None:
    """The paused consolidation run whose asked questions are all answered (approvals aside)."""
    run = active_run(db, repo)
    if run is None or run.status is not RunStatus.PAUSED:
        return None
    waiting = views.waiting_questions(home, run)
    if waiting is None:
        return None
    holding = [q for q in waiting if q.get("kind") not in NOT_HOLDING]
    return None if holding else run


def merge_if_passing(repo: Repo, where: Path) -> branch.MergeOutcome:
    """Merge the consolidation branch only on a recorded PASS that still describes the documents."""
    path = where / verdicts.VERDICT_FILE
    recorded = verdicts.from_text(path.read_text(encoding="utf-8")) if path.is_file() else None
    try:
        if recorded is None or not recorded.verdict.passed:
            return branch.MergeOutcome(False, "no PASS verdict is recorded")
        if recorded.fingerprint != fingerprint.of_dir(where):
            return branch.MergeOutcome(
                False, "the consolidation documents changed since the verdict; validate again"
            )
        return branch.merge_into_default(repo, where)
    except (git.GitError, RunError, OSError) as exc:
        return branch.MergeOutcome(False, f"could not merge: {exc}")


def merge(db: Database, home: Home, repo: Repo, consolidation_branch: str) -> branch.MergeOutcome:
    """``compose consolidation merge``: retry merging a passing consolidation branch."""
    where = workdir(home, repo, consolidation_branch)
    if where is None:
        raise RunError(
            f"Repo {repo.name} has no {consolidation_branch} branch; run compose consolidation"
        )
    running = active_run(db, repo)
    if running is not None and running.status is RunStatus.RUNNING:
        raise RunError(f"Fidelity Consolidation run {running.id} is running; merge after it stops")
    return merge_if_passing(repo, where)


def consolidation_sources(
    home: Home, repo: Repo, consolidation_branch: str, sources: list[str]
) -> tuple[list[str], list[str]]:
    """``sources`` with the recorded design summary first, and any warnings.

    A summary that isn't recorded (a brainstorming session that never finished) is left out, with a
    warning. Without a consolidation branch (consolidation merged and the branch is gone), the
    summary is read from the repo's checkout, which the new consolidation branch starts from.
    """
    where = workdir(home, repo, consolidation_branch) or Path(repo.path)
    path = compat.on_disk(where, design.DESIGN_FILE)
    if design.is_recorded(path):
        return [design.DESIGN_FILE, *(s for s in sources if s != design.DESIGN_FILE)], []
    if path.exists():
        return sources, [DRAFT_WARNING]
    return sources, []


def _brainstorming_turn(home: Home, run: Run) -> int | None:
    """The paused run's waiting turn, else the turns completed so far."""
    waiting = views.waiting_message(home, run)
    if waiting is not None and waiting.get("turn") is not None:
        return int(waiting["turn"])
    try:
        state = RunFiles(home.run_dir(run.id)).read_state()
    except (OSError, ValueError):
        return None
    turn = state.conversations.get("talk", {}).get("turn")
    return int(turn) if turn is not None else None


def brainstorming_status(
    db: Database, home: Home, repo: Repo, consolidation_branch: str
) -> dict[str, Any]:
    """The design summary, the brainstorming run in progress and whether consolidation accounts for
    it."""
    found = foundation_run(db, repo)
    running = found if found is not None and found.workflow_id == BRAINSTORMING else None
    where = workdir(home, repo, consolidation_branch) or Path(repo.path)  # merged, branch gone
    recorded = design.is_recorded(compat.on_disk(where, design.DESIGN_FILE))
    data: dict[str, Any] = {
        "summary": design.brief(where),
        "accounted": recorded and not coverage.design_problems(where / compat.docs_dir(where)),
    }
    data["active_run"] = views.run_brief(db, running) if running else None
    data["turn"] = _brainstorming_turn(home, running) if running else None
    # cleared by POST /brainstorming/reset and nothing started since: show an empty slate
    data["cleared"] = running is None and brainstorming_cleared(db, repo)
    return data


def brainstorming_cleared(db: Database, repo: Repo) -> bool:
    """Whether the repo's brainstorming was reset after its latest brainstorming (or any, when
    there is none) was created: no brainstorming session has started since the reset."""
    resets = store.select(
        db,
        AuditEntry,
        "repo_id = ? AND action = ? AND result = ?",
        (repo.id, "reset_brainstorming", "ok"),
        "id DESC",
    )
    if not resets:
        return False
    latest = store.select(
        db,
        Run,
        "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
        (repo.id, BRAINSTORMING),
        "created_at DESC, id DESC",
    )
    return not latest or resets[0].ts >= latest[0].created_at


def status(db: Database, home: Home, repo: Repo, consolidation_branch: str) -> dict[str, Any]:
    """Free, no model call: documents, verdict, questions, constitution and build readiness."""
    is_started = started(repo, consolidation_branch)
    where = workdir(home, repo, consolidation_branch) if is_started else None
    root = where or Path(repo.path)  # consolidation done in the user's own checkout
    run = active_run(db, repo)
    checked = preflight.check(repo, consolidation_branch=consolidation_branch)
    data: dict[str, Any] = {
        "repo": repo.name,
        "started": is_started,
        "branch": consolidation_branch,
        "worktree": str(where) if where else None,
        "documents": {},
        "fingerprint": None,
        "verdict": None,
        "questions": {"pending": 0, "holding": 0, "ids": []},
        "constitution": {"fingerprint": None, "current": False},
        "coverage": None,
        "active_run": views.run_brief(db, run) if run else None,
        "brainstorming": brainstorming_status(db, home, repo, consolidation_branch),
        "build": {
            "ok": checked.ok,
            "problems": [{"message": p.message, "fix": p.fix} for p in checked.problems],
            "warnings": checked.warnings,
        },
    }
    if not is_started:
        return data
    found = summary.summary(root)
    data["documents"] = found["documents"] if found else {}
    fp = fingerprint.of_dir(root)
    data["fingerprint"] = fp
    path = compat.on_disk(root, verdicts.VERDICT_FILE)
    recorded = verdicts.from_text(path.read_text(encoding="utf-8")) if path.is_file() else None
    if recorded is not None:
        data["verdict"] = {
            "result": recorded.verdict.result,
            "incomplete": recorded.verdict.incomplete,
            "fingerprint": recorded.fingerprint,
            "run_id": recorded.run_id,
            "at": recorded.at,
            "current": recorded.fingerprint == fp,
        }
    try:
        waiting = questions.pending(questions.load(compat.on_disk(root, QUESTIONS_PATH)))
    except InputError as exc:
        data["questions"]["error"] = str(exc)
        waiting = []
    data["questions"].update(
        pending=len(waiting),
        holding=sum(1 for q in waiting if q.kind not in NOT_HOLDING),
        ids=[q.id for q in waiting],
    )
    file = root / constitution.CONSTITUTION_FILE
    stamped = constitution.read_text(file.read_text(encoding="utf-8")) if file.is_file() else None
    data["constitution"] = {"fingerprint": stamped, "current": stamped == fp}
    data["coverage"] = coverage.counts(root / compat.docs_dir(root))
    return data


def spec_input(definition: Workflow) -> str:
    """The input ``compose build`` puts the description in: the first required string."""
    for name, spec in definition.inputs.items():
        if spec.required and spec.type is InputType.STRING:
            return name
    raise InputError(
        f"Workflow {definition.id} has no required string input to take the description;"
        " use compose run with -i instead"
    )


def build_inputs(
    definition: Workflow, description: str, inputs: Mapping[str, Any] | None
) -> dict[str, Any]:
    name = spec_input(definition)
    given = dict(inputs or {})
    if name in given:
        raise InputError(f"Input {name!r} is the build description; don't also give it as input")
    return {**given, name: description}
