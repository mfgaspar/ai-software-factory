"""The internal ``consolidation`` step: compose's own bookkeeping in consolidation runs.

``record-verdict`` reads the validator's last line and writes ``.consolidation/verdict.yml``, as
FAIL while an approved design summary has items the coverage record doesn't account for;
``publish-memory`` copies the documents to ``.compose/memory/`` and writes its index,
stamped with the fingerprint it came from;
``check-questions`` checks the coverage record and the pending questions against the
manifest's areas, and reports what it finds without ever failing the run;
``check-design-summary`` checks an approved design summary and, when it is clean, records the
approval (a brainstorming session's ``talk`` step gets a fix turn for the problems it reports;
without a conversation, the summary goes back to draft); in a handoff round it checks the draft once
the review is READY, and approves nothing; ``require-design-summary`` fails a brainstorming session
whose conversation ended (out of turns) before ``check-design-summary`` recorded an approval;
``commit`` commits the consolidation paths on the consolidation branch; ``merge`` fast-forwards the
default branch after a PASS that still holds. Only built-in workflows may use it.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any

from compose.consolidation import (
    branch,
    constitution,
    coverage,
    design,
    fingerprint,
    memory,
    service,
    verdict,
)
from compose.core.models import StepExec
from compose.repos.git import GitError
from compose.runner.context import Scope
from compose.runner.steps import conversation
from compose.runner.steps.base import Outcome
from compose.runner.steps.questions import answerer
from compose.workflows.schema import ConsolidationStep

if TYPE_CHECKING:
    from compose.runner.runner import RunContext

CONSOLIDATION_WORKFLOWS = (
    "consolidation",
    "consolidation-validate",
    "brainstorming",
    "brainstorming-check",
)
TALK_STEP = (
    "talk"  # the brainstorming session's conversation step, whose person approved the summary
)
CHECK_STEP = "check"  # the brainstorming session's check-design-summary step


def mode_of(workflow_id: str, inputs: dict[str, Any]) -> str:
    """The consolidation mode a run works in, for commit messages."""
    if workflow_id == "consolidation-validate":
        return "validate"
    if workflow_id in ("brainstorming", "brainstorming-check"):
        return "brainstorming"
    return str(inputs.get("mode") or "mixed")


def commit_message(rc: RunContext, status: str | None = None) -> str:
    mode = mode_of(rc.definition.id, rc.run.inputs)
    suffix = f" ({status})" if status else ""
    return f"consolidation: {mode} run {rc.shared.root_run_id}{suffix}"


async def execute(rc: RunContext, step: ConsolidationStep, row: StepExec, scope: Scope) -> Outcome:
    workdir = rc.worktree
    if step.action == "record-verdict":
        result = rc.results.get(step.from_step or "") or {}
        text = (result.get("output") or {}).get("text") or ""
        found = verdict.parse(str(text))
        unaccounted = coverage.design_problems(workdir / fingerprint.CONSOLIDATION_DIR)
        extra: dict[str, Any] = {}
        if unaccounted:  # the model's PASS can't stand while a design item is unaccounted for
            # items, not problems: "-" is the record as a whole (a stale revision), no item
            items = len({p["id"] for p in unaccounted if p["id"] != "-"})
            found = verdict.Verdict("FAIL", (found.incomplete or 0) + items, tuple(unaccounted))
            extra = {"design_problems": len(unaccounted)}
        fp = fingerprint.of_dir(workdir)
        verdict.write(workdir, found, fp, rc.shared.root_run_id)
        rc.emit(
            "consolidation_verdict", exec_id=row.id, result=found.result, fingerprint=fp, **extra
        )
        return Outcome.ok(
            result=found.result,
            incomplete=found.incomplete,
            fingerprint=fp,
            constitution_current=_constitution_fingerprint(workdir) == fp,
            **({"design_problems": unaccounted} if unaccounted else {}),
        )
    if step.action == "publish-memory":
        fp = fingerprint.of_dir(workdir)
        try:
            published = memory.publish(workdir, fp)
        except memory.PublishError as exc:
            return Outcome.failed(f"could not publish {memory.MEMORY_DIR}: {exc}")
        return Outcome.ok(
            fingerprint=fp, written=len(published.written), removed=len(published.removed)
        )
    if step.action == "check-questions":
        problems = coverage.check(workdir / fingerprint.CONSOLIDATION_DIR)
        rc.emit(
            "consolidation_question_checks", exec_id=row.id, count=len(problems), problems=problems
        )
        return Outcome.ok(count=len(problems), problems=problems)
    if step.action == "check-design-summary":
        return _check_design(rc, row)
    if step.action == "require-design-summary":
        return _require_design(rc)
    if step.action == "commit":
        try:
            sha = branch.commit_paths(workdir, commit_message(rc))
        except GitError as exc:
            return Outcome.failed(f"could not commit the consolidation files: {exc}")
        return Outcome.ok(sha=sha)
    return _merge(rc, row)


def _check_design(rc: RunContext, row: StepExec) -> Outcome:
    """Check the working summary once approved; approve it when clean. Never fails.

    A summary not (yet) approved has no problems to report: reporting one would turn the
    person's next turn into a fix turn.
    """
    workdir = rc.worktree
    talk = rc.state.conversations.get(TALK_STEP) or {}
    # the file the conversation works on (the one design.prepare gave it)
    path = workdir / talk["file"] if talk.get("file") else design.working_path(workdir)
    if conversation.reviewing(talk):  # a handoff round: only the card's Start approves
        conversation.restore_review(rc, row)  # the review's changes to compose's own data
        if design.is_approved(path):
            design.set_draft(path)
        if not conversation.review_ready(rc):
            return Outcome.ok(ok=False, approved=False, problems=[])
        # problems get a fix turn; none, and the conversation waits for the handoff decision
        return Outcome.ok(ok=False, approved=False, problems=_design_problems(rc, row, path))
    if not design.is_approved(path):
        return Outcome.ok(ok=False, approved=False, problems=[])
    problems = _design_problems(rc, row, path)
    if problems:
        if TALK_STEP not in rc.state.conversations:
            # no conversation to fix it (brainstorming-check): the commit after this step must
            # not carry an approval compose never recorded
            design.set_draft(path)
        return Outcome.ok(ok=False, approved=True, problems=problems)
    by = talk.get("approved_by") or rc.run.started_by or answerer(workdir)
    said = talk.get("approved_at")  # the approving message's time; else now (interactive)
    at = datetime.fromisoformat(said) if said else datetime.now(UTC)
    design.approve(workdir, str(by), at)
    return Outcome.ok(ok=True, approved=True, problems=[])


def _design_problems(rc: RunContext, row: StepExec, path: Path) -> list[str]:
    """The format check of the working summary (against the approved one, in a revision)."""
    workdir = rc.worktree
    revising = path == workdir / design.NEXT_FILE
    previous = design.load(workdir / design.DESIGN_FILE) if revising else None
    problems = design.problems(path.read_bytes().decode("utf-8"), previous)
    rc.emit("consolidation_design_checks", exec_id=row.id, count=len(problems), problems=problems)
    return problems


def _require_design(rc: RunContext) -> Outcome:
    """Fail unless the last ``check`` recorded the approval: the conversation ran out of
    turns. The run can't continue; its draft is committed with the failure."""
    check = (rc.results.get(CHECK_STEP) or {}).get("output") or {}
    if check.get("ok"):
        return Outcome.ok(approved=True)
    turns = (rc.state.conversations.get(TALK_STEP) or {}).get("turn") or 0
    run_id = rc.shared.root_run_id
    return Outcome.failed(
        f"the conversation ended after {turns} turn(s) without an approved design summary;"
        f" the draft is kept on the consolidation branch. Abort it with compose abort {run_id},"
        " then start a new compose brainstorming"
    )


def _constitution_fingerprint(workdir: Path) -> str | None:
    path = workdir / constitution.CONSTITUTION_FILE
    return constitution.read_text(path.read_text(encoding="utf-8")) if path.is_file() else None


def _merge(rc: RunContext, row: StepExec) -> Outcome:
    """Merge only on a recorded PASS that still describes the documents; never fail."""
    outcome = service.merge_if_passing(rc.repo, rc.worktree)
    if not outcome.merged:
        rc.emit("consolidation_merge_pending", exec_id=row.id, reason=outcome.pending_reason)
        return Outcome.ok(merged=False, pending_reason=outcome.pending_reason)
    rc.emit("consolidation_merged", exec_id=row.id, branch=branch.default_branch(rc.repo))
    return Outcome.ok(merged=True, pending_reason=None)
