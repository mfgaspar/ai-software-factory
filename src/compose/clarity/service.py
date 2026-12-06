"""What ``compose clarity`` and the clarity API routes share: status, questions, answers,
merge, and the input name ``compose build`` fills.

Answers are repo-level: they're written into the questions file in the clarity worktree,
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
from compose.clarity import (
    branch,
    constitution,
    coverage,
    design,
    fingerprint,
    preflight,
    questions,
    summary,
)
from compose.clarity import verdict as verdicts
from compose.core import store
from compose.core.db import Database
from compose.core.home import Home
from compose.core.models import Repo, Run, RunStatus
from compose.repos import git
from compose.runner.errors import InputError, RunError
from compose.runner.state import RunFiles
from compose.tracking import views
from compose.workflows.schema import InputType, Workflow

QUESTIONS_PATH = f"{fingerprint.CLARITY_DIR}/{questions.QUESTIONS_FILE}"
NOT_HOLDING = frozenset({"approval"})
BRAINSTORM = "brainstorm"  # the workflow whose failed runs still hold the foundation lock
DRAFT_WARNING = (
    "An unapproved design summary from an unfinished brainstorm is not used;"
    " finish it with compose brainstorm or remove it"
)


@dataclass(frozen=True)
class Answered:
    recorded: list[questions.Question]
    resumable: Run | None  # the paused clarity run these answers unblock


def started(repo: Repo, clarity_branch: str) -> bool:
    """The repo has a clarity branch, or ``.clarity/`` on its default branch."""
    root = Path(repo.path)
    if git.branch_exists(root, clarity_branch):
        return True
    base = branch.default_branch(repo)
    proc = git.run_git(root, "ls-tree", "--name-only", base, "--", fingerprint.CLARITY_DIR)
    return proc.returncode == 0 and bool(proc.stdout.strip())


def workdir(home: Home, repo: Repo, clarity_branch: str, *, create: bool = False) -> Path | None:
    """Where the repo's clarity documents are worked on: the clarity worktree.

    Without a clarity branch that's None, unless ``create`` (the branch is made from the
    default branch). The worktree is never brought up to date here: only runs do that.
    """
    if not create and not git.branch_exists(Path(repo.path), clarity_branch):
        return None
    return branch.ensure_worktree(home, repo, branch=clarity_branch, update=False)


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
    a failed brainstorm that no later repo-scoped root run has followed (it is resumed or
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
    if newest is None or newest.workflow_id != BRAINSTORM:
        return None
    return newest if newest.status is RunStatus.FAILED else None


def foundation_refusal(repo: Repo, run_id: str, workflow_id: str, status: RunStatus) -> str:
    """Why a foundation run can't start while ``run_id`` holds the lock, and the fix."""
    if workflow_id == BRAINSTORM and status is RunStatus.FAILED:
        return (
            f"Brainstorm {run_id} stopped with an error; continue it with compose brainstorm,"
            f" or compose abort {run_id}"
        )
    return (
        f"Repo {repo.name} already has an active foundation run ({run_id}, {workflow_id});"
        f" answer it, or compose abort {run_id}"
    )


def pending(home: Home, repo: Repo, clarity_branch: str) -> list[questions.Question]:
    """The repo's pending questions, in the order they're asked."""
    where = workdir(home, repo, clarity_branch)
    if where is None:
        return []
    return questions.pending(questions.load(where / QUESTIONS_PATH))


def question_list(
    home: Home, repo: Repo, clarity_branch: str, *, include_answered: bool = False
) -> list[questions.Question]:
    """List pending questions by default, or all non-obsolete questions for history."""
    where = workdir(home, repo, clarity_branch)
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
    clarity_branch: str,
    answers: Mapping[str, str],
    by: str,
) -> Answered:
    """Record ``answers`` (all or nothing) and say which paused run they unblock."""
    if not answers:
        raise InputError("no answers given")
    where = workdir(home, repo, clarity_branch)
    if where is None or not (where / QUESTIONS_PATH).is_file():
        raise InputError(f"Repo {repo.name} has no clarity questions; start with compose clarity")
    recorded = questions.record(where / QUESTIONS_PATH, answers, by, datetime.now(UTC))
    return Answered(recorded, resumable(db, home, repo))


def resumable(db: Database, home: Home, repo: Repo) -> Run | None:
    """The paused clarity run whose asked questions are all answered (approvals aside)."""
    run = active_run(db, repo)
    if run is None or run.status is not RunStatus.PAUSED:
        return None
    waiting = views.waiting_questions(home, run)
    if waiting is None:
        return None
    holding = [q for q in waiting if q.get("kind") not in NOT_HOLDING]
    return None if holding else run


def merge_if_passing(repo: Repo, where: Path) -> branch.MergeOutcome:
    """Merge the clarity branch only on a recorded PASS that still describes the documents."""
    path = where / verdicts.VERDICT_FILE
    recorded = verdicts.from_text(path.read_text(encoding="utf-8")) if path.is_file() else None
    try:
        if recorded is None or not recorded.verdict.passed:
            return branch.MergeOutcome(False, "no PASS verdict is recorded")
        if recorded.fingerprint != fingerprint.of_dir(where):
            return branch.MergeOutcome(
                False, "the clarity documents changed since the verdict; validate again"
            )
        return branch.merge_into_default(repo, where)
    except (git.GitError, RunError, OSError) as exc:
        return branch.MergeOutcome(False, f"could not merge: {exc}")


def merge(db: Database, home: Home, repo: Repo, clarity_branch: str) -> branch.MergeOutcome:
    """``compose clarity merge``: retry merging a passing clarity branch."""
    where = workdir(home, repo, clarity_branch)
    if where is None:
        raise RunError(f"Repo {repo.name} has no {clarity_branch} branch; run compose clarity")
    running = active_run(db, repo)
    if running is not None and running.status is RunStatus.RUNNING:
        raise RunError(f"Clarity run {running.id} is running; merge after it stops")
    return merge_if_passing(repo, where)


def clarity_sources(
    home: Home, repo: Repo, clarity_branch: str, sources: list[str]
) -> tuple[list[str], list[str]]:
    """``sources`` with the recorded design summary first, and any warnings.

    A summary that isn't recorded (a brainstorm that never finished) is left out, with a
    warning. Without a clarity branch (clarity merged and the branch is gone), the summary is
    read from the repo's checkout, which the new clarity branch starts from.
    """
    where = workdir(home, repo, clarity_branch) or Path(repo.path)
    path = where / design.DESIGN_FILE
    if design.is_recorded(path):
        return [design.DESIGN_FILE, *(s for s in sources if s != design.DESIGN_FILE)], []
    if path.exists():
        return sources, [DRAFT_WARNING]
    return sources, []


def _brainstorm_turn(home: Home, run: Run) -> int | None:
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


def brainstorm_status(db: Database, home: Home, repo: Repo, clarity_branch: str) -> dict[str, Any]:
    """The design summary, the brainstorm run in progress and whether clarity accounts for it."""
    found = foundation_run(db, repo)
    running = found if found is not None and found.workflow_id == BRAINSTORM else None
    where = workdir(home, repo, clarity_branch) or Path(repo.path)  # merged, branch gone
    recorded = design.is_recorded(where / design.DESIGN_FILE)
    data: dict[str, Any] = {
        "summary": design.brief(where),
        "accounted": recorded and not coverage.design_problems(where / fingerprint.CLARITY_DIR),
    }
    data["active_run"] = views.run_brief(db, running) if running else None
    data["turn"] = _brainstorm_turn(home, running) if running else None
    # the server starts clarity when this brainstorm's summary is approved
    data["then_clarity"] = bool(running and running.inputs.get("then_clarity") is True)
    data["automatic_handoff"] = _failed_automatic_handoff(db, repo)
    # cleared by POST /brainstorm/reset and nothing started since: show an empty slate
    data["cleared"] = running is None and brainstorm_cleared(db, repo)
    return data


def brainstorm_cleared(db: Database, repo: Repo) -> bool:
    """Whether the repo's brainstorm was reset after its latest brainstorm (or any, when
    there is none) was created: no brainstorm has started since the reset."""
    resets = store.select(
        db,
        AuditEntry,
        "repo_id = ? AND action = ? AND result = ?",
        (repo.id, "reset_brainstorm", "ok"),
        "id DESC",
    )
    if not resets:
        return False
    latest = store.select(
        db,
        Run,
        "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
        (repo.id, BRAINSTORM),
        "created_at DESC, id DESC",
    )
    return not latest or resets[0].ts >= latest[0].created_at


def _failed_automatic_handoff(db: Database, repo: Repo) -> dict[str, str] | None:
    """The latest approved auto-handoff refusal, unless a later Clarity run succeeded."""
    brainstorms = store.select(
        db,
        Run,
        "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
        (repo.id, BRAINSTORM),
        "created_at DESC, id DESC",
    )
    if not brainstorms:
        return None
    run = brainstorms[0]
    if run.status is not RunStatus.COMPLETED or run.inputs.get("then_clarity") is not True:
        return None

    refusals = store.select(
        db,
        AuditEntry,
        "repo_id = ? AND action = ? AND run_id = ?",
        (repo.id, "start_clarity_refused", run.id),
        "id DESC",
    )
    if not refusals:
        return None
    refusal = refusals[0]

    clarity_runs = store.select(
        db,
        Run,
        "repo_id = ? AND workflow_id = ? AND parent_run_id IS NULL",
        (repo.id, "clarity"),
        "created_at DESC, id DESC",
    )
    if any(clarity_run.created_at > refusal.ts for clarity_run in clarity_runs):
        return None
    return {
        "status": "failed",
        "reason": str(refusal.detail.get("error") or "Automatic Clarity start was refused"),
        "mode": str(refusal.detail.get("mode") or run.inputs.get("clarity_mode") or "mixed"),
    }


def status(db: Database, home: Home, repo: Repo, clarity_branch: str) -> dict[str, Any]:
    """Free, no model call: documents, verdict, questions, constitution and build readiness."""
    is_started = started(repo, clarity_branch)
    where = workdir(home, repo, clarity_branch) if is_started else None
    root = where or Path(repo.path)  # clarity done in the user's own checkout
    run = active_run(db, repo)
    checked = preflight.check(repo, clarity_branch=clarity_branch)
    data: dict[str, Any] = {
        "repo": repo.name,
        "started": is_started,
        "branch": clarity_branch,
        "worktree": str(where) if where else None,
        "documents": {},
        "fingerprint": None,
        "verdict": None,
        "questions": {"pending": 0, "holding": 0, "ids": []},
        "constitution": {"fingerprint": None, "current": False},
        "coverage": None,
        "active_run": views.run_brief(db, run) if run else None,
        "brainstorm": brainstorm_status(db, home, repo, clarity_branch),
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
    path = root / verdicts.VERDICT_FILE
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
        waiting = questions.pending(questions.load(root / QUESTIONS_PATH))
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
    data["coverage"] = coverage.counts(root / fingerprint.CLARITY_DIR)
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
