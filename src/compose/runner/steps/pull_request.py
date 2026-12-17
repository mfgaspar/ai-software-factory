"""``pull-request`` steps: commit, push and open a GitHub pull request."""

from __future__ import annotations

import re
import subprocess
from pathlib import Path
from typing import TYPE_CHECKING

from compose.core.models import StepExec
from compose.repos import features, git, pull_requests
from compose.runner.context import Scope
from compose.runner.steps.base import Outcome
from compose.workflows.schema import PullRequestStep

if TYPE_CHECKING:
    from compose.runner.runner import RunContext


async def execute(
    rc: RunContext, step: PullRequestStep, row: StepExec, scope: Scope
) -> Outcome:
    branch = rc.feature.branch if rc.feature is not None else None
    rc.record_action(
        row.id,
        None,
        kind="tool_call",
        tool_name="pull-request",
        input_summary=branch or "no feature branch",
    )
    if rc.feature is None:
        reason = "This workflow run has no feature branch."
        rc.record_action(
            row.id,
            None,
            kind="tool_result",
            tool_name="pull-request",
            result_summary=reason,
        )
        return Outcome.ok(state="skipped", reason=reason)

    tasks_file = rc.worktree / features.SPECS_DIR / rc.feature.name / "tasks.md"
    if tasks_file.is_file():
        if re.search(r"^[ \t]*- \[ \]", tasks_file.read_text(), re.MULTILINE):
            reason = "Open tasks remain in the feature checklist."
            rc.record_action(
                row.id,
                None,
                kind="tool_result",
                tool_name="pull-request",
                result_summary=reason,
            )
            return Outcome.ok(state="skipped", reason=reason)
    elif rc.definition.id in {"automated", "quick", "full-cycle"}:
        reason = "The feature task checklist is missing."
        rc.record_action(
            row.id,
            None,
            kind="tool_result",
            tool_name="pull-request",
            result_summary=reason,
        )
        return Outcome.ok(state="skipped", reason=reason)

    title = rc.render_text(step.title, scope)
    body = rc.render_text(step.body, scope)
    if not title.strip() or not body.strip():
        error = "Pull request title and body must not be empty."
        rc.record_action(
            row.id,
            None,
            kind="tool_result",
            tool_name="pull-request",
            result_summary=error,
            is_error=True,
        )
        return Outcome.failed(error)
    try:
        rc.runner.commit_feature_before_pull_request(rc)
        base = rc.repo.default_branch or git.default_branch(Path(rc.repo.path))
        result = pull_requests.publish_github_pull_request(
            rc.worktree, rc.feature.branch, base, title, body
        )
    except (
        pull_requests.PullRequestError,
        git.GitError,
        OSError,
        subprocess.TimeoutExpired,
    ) as exc:
        error = str(exc)
        rc.record_action(
            row.id,
            None,
            kind="tool_result",
            tool_name="pull-request",
            result_summary=error,
            is_error=True,
        )
        return Outcome.failed(error)

    output: dict[str, str] = {"state": result.state}
    if result.url is not None:
        output["url"] = result.url
    if result.reason is not None:
        output["reason"] = result.reason
    summary = result.url or result.reason or result.state
    rc.record_action(
        row.id,
        None,
        kind="tool_result",
        tool_name="pull-request",
        result_summary=summary,
    )
    return Outcome.ok(**output)
