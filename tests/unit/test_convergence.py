"""The convergence check steps of the built-in workflows are shell steps with fixed ids."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from compose.engines.fake import Script, edit
from compose.workflows import loader
from compose.workflows.verification import verification_retry
from tests.unit.runner_helpers import Env


def _top_level_ids(name: str) -> list[str]:
    return [s.id for s in loader.resolve(name, None).definition.steps]


def test_converged_check_follows_the_loop() -> None:
    ids = _top_level_ids("automated")
    assert ids[ids.index("converge-loop") + 1] == "converged-check"
    ids = _top_level_ids("bugfix")
    # bugfix verifies a passing fix first, and its check also looks at the verification
    assert ids[ids.index("fix-loop") :] == ["fix-loop", "verify-if-passing", "converged-check"]


def test_retry_workflows_start_at_the_loop() -> None:
    assert _top_level_ids("automated-retry") == ["retry-if-needed", "converged-check"]
    assert _top_level_ids("bugfix-retry") == ["fix-loop", "verify-if-passing", "converged-check"]


def test_converged_check_is_not_forgiving() -> None:
    for name in ("automated", "bugfix", "automated-retry", "bugfix-retry"):
        step = next(
            s for s in loader.resolve(name, None).definition.steps if s.id == "converged-check"
        )
        assert step.continue_on_error is False


@pytest.mark.parametrize("name", ["automated", "automated-retry"])
def test_converged_check_needs_tasks_md(name: str, tmp_path: Path) -> None:
    """No tasks.md is unconverged too: the check never passes on work it can't see."""
    step = next(s for s in loader.resolve(name, None).definition.steps if s.id == "converged-check")
    assert step.run is not None
    tasks = tmp_path / "tasks.md"

    def check() -> subprocess.CompletedProcess[str]:
        env = {"TASKS_FILE": str(tasks), "PATH": "/usr/bin:/bin"}
        return subprocess.run(["sh", "-c", step.run], env=env, capture_output=True, text=True)

    missing = check()
    assert missing.returncode == 0 and missing.stdout == "missing_tasks\n"
    tasks.write_text("- [x] T001 done\n- [ ] T002 open\n")
    assert check().stdout == "open_tasks\n2:- [ ] T002 open\n"
    tasks.write_text("- [x] T001 done\n")
    assert check().stdout == "verified\n"
    tasks.unlink()
    tasks.mkdir()
    assert check().returncode == 2


def test_invalid_or_conflicting_retry_notes_do_not_authorize_another_attempt() -> None:
    open_task = "1:- [ ] T001 Verify Safari\n"
    note = (
        '{"task_id":"T001","disposition":"retryable","reason":"Timeout",'
        '"next_action":"Run the check again"}'
    )
    assert not verification_retry("COMPOSE_VERIFICATION: malformed", open_task, open_task)
    duplicates = f"COMPOSE_VERIFICATION: [{note},{note}]"
    assert not verification_retry(duplicates, open_task, open_task)


@pytest.mark.parametrize(
    ("mode", "expected_attempts", "expected_outcome"),
    [
        ("retryable", 2, "verified"),
        ("blocked", 1, "buggy"),
        ("persistent", 3, "buggy"),
        ("closed_id", 1, "buggy"),
        ("verify_only", 0, "buggy"),
    ],
)
async def test_verification_retry_policy(
    env: Env, mode: str, expected_attempts: int, expected_outcome: str
) -> None:
    if mode == "verify_only":
        env.fake.scripts = lambda *args: pytest.fail("verify-only must not use the engine")
    seed = env.workflow(
        """
        workflow: {id: seed, name: Seed}
        steps:
          - id: seed
            env: {TASKS: "{{ context.feature.dir }}/tasks.md"}
            run: |
              mkdir -p "$(dirname "$TASKS")"
              printf '%s\\n' '- [ ] T001 Verify Safari' > "$TASKS"
        """
    )
    run = await env.runner().start(env.repo, seed)
    worktree = env.worktree(run)
    tasks = next(worktree.glob("specs/*/tasks.md"))
    attempts = 0

    def script(task, cwd, options):  # type: ignore[no-untyped-def]
        nonlocal attempts
        if "COMPOSE_VERIFICATION:" not in (task.args or ""):
            return Script([])
        attempts += 1
        if mode == "retryable" and attempts == 2:
            return Script(edit(str(tasks.relative_to(worktree)), "- [x] T001 Verify Safari\n"))
        task_id = "T002" if mode == "closed_id" else "T001"
        disposition = "blocked" if mode == "blocked" else "retryable"
        return Script(
            [],
            final_text=(
                f'COMPOSE_VERIFICATION: [{{"task_id":"{task_id}","disposition":"{disposition}",'
                '"reason":"Safari check unavailable","next_action":"Run the Safari quickstart"}]'
            ),
        )

    if mode != "verify_only":
        env.fake.scripts = script
    retry = await env.runner().start(
        env.repo,
        "automated-retry",
        {"verify_only": True} if mode == "verify_only" else {},
        feature=tasks.parent.name,
    )
    assert retry.status.value == "completed", retry.error
    assert attempts == expected_attempts
    assert retry.outputs is not None
    assert retry.outputs["verification"]["outcome"] == expected_outcome
    if mode == "blocked":
        (task,) = retry.outputs["verification"]["tasks"]
        assert task["next_action"] == "Run the Safari quickstart"


@pytest.mark.parametrize("name", ["bugfix", "bugfix-retry"])
def test_bugfix_converged_check_fails_on_failing_tests_or_verification(name: str) -> None:
    step = next(s for s in loader.resolve(name, None).definition.steps if s.id == "converged-check")
    assert step.run is not None

    def check(test_exit: str, report: str) -> subprocess.CompletedProcess[str]:
        env = {"TEST_EXIT": test_exit, "VERIFY_REPORT": report, "PATH": "/usr/bin:/bin"}
        return subprocess.run(["sh", "-c", step.run], env=env, capture_output=True, text=True)

    failing = check("1", "")
    assert failing.returncode == 1 and "unconverged: tests still fail" in failing.stderr
    for report in ("Checks.\nRESULT: failed", "**RESULT: failed**", "RESULT:failed\n"):
        refuted = check("0", report)
        assert refuted.returncode == 1, report
        assert "unconverged: verification failed" in refuted.stderr
    for report in ("RESULT: verified", "Checks.\nRESULT: partial", ""):
        assert check("0", report).returncode == 0, report
