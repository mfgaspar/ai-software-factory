"""The convergence check steps of the built-in workflows are shell steps with fixed ids."""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest

from compose.workflows import loader


def _top_level_ids(name: str) -> list[str]:
    return [s.id for s in loader.resolve(name, None).definition.steps]


def test_converged_check_follows_the_loop() -> None:
    ids = _top_level_ids("automated")
    assert ids[ids.index("converge-loop") + 1] == "converged-check"
    ids = _top_level_ids("bugfix")
    # bugfix verifies a passing fix first, and its check also looks at the verification
    assert ids[ids.index("fix-loop") :] == ["fix-loop", "verify-if-passing", "converged-check"]


def test_retry_workflows_start_at_the_loop() -> None:
    assert _top_level_ids("automated-retry") == ["converge-loop", "converged-check"]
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
    assert missing.returncode == 1 and "unconverged: no tasks.md" in missing.stderr
    tasks.write_text("- [x] T001 done\n- [ ] T002 open\n")
    assert check().returncode == 1
    tasks.write_text("- [x] T001 done\n")
    assert check().returncode == 0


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
