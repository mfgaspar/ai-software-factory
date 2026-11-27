"""The convergence check steps of the built-in workflows are shell steps with fixed ids."""

from __future__ import annotations

from compose.workflows import loader


def _top_level_ids(name: str) -> list[str]:
    return [s.id for s in loader.resolve(name, None).definition.steps]


def test_converged_check_follows_the_loop() -> None:
    ids = _top_level_ids("automated")
    assert ids[ids.index("converge-loop") + 1] == "converged-check"
    ids = _top_level_ids("bugfix")
    assert ids[ids.index("fix-loop") + 1 : ids.index("fix-loop") + 3] == [
        "converged-check",
        "verify",
    ]


def test_retry_workflows_start_at_the_loop() -> None:
    assert _top_level_ids("automated-retry") == ["converge-loop", "converged-check"]
    assert _top_level_ids("bugfix-retry") == ["fix-loop", "converged-check", "verify"]


def test_converged_check_is_not_forgiving() -> None:
    for name in ("automated", "bugfix", "automated-retry", "bugfix-retry"):
        step = next(
            s for s in loader.resolve(name, None).definition.steps if s.id == "converged-check"
        )
        assert step.continue_on_error is False
