"""The consolidation verdict: the validator's last line, recorded in ``.consolidation/verdict.yml``.

``/consolidation-validate`` ends with ``CONSOLIDATION: PASS`` or ``CONSOLIDATION: FAIL (<n>
incomplete)``. Anything else (no line, a malformed one) counts as FAIL with an unknown count.
compose records ``{result, incomplete, fingerprint, run_id, at}`` so a later check can tell whether
the verdict still describes the documents. While an approved design summary has items the coverage
record doesn't account for, the verdict is FAIL and also carries ``design_problems: [{id,
problem}]``; without any, the file is written exactly as before.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

import yaml

from compose.consolidation import compat
from compose.repos import git
from compose.runner.state import atomic_write

VERDICT_FILE = ".consolidation/verdict.yml"
Result = Literal["PASS", "FAIL"]
_LINE = re.compile(
    rf"^(?:{'|'.join(compat.VERDICT_PREFIXES)}): (?:(PASS)|FAIL \((\d+) incomplete\))$"
)


@dataclass(frozen=True)
class Verdict:
    result: Result
    incomplete: int | None = 0
    design_problems: tuple[dict[str, str], ...] = ()

    @property
    def passed(self) -> bool:
        return self.result == "PASS"


@dataclass(frozen=True)
class Recorded:
    """A verdict as recorded in ``verdict.yml``."""

    verdict: Verdict
    fingerprint: str
    run_id: str | None
    at: str | None


def parse(text: str) -> Verdict:
    """The verdict in the last non-empty line of ``text``."""
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    match = _LINE.match(lines[-1]) if lines else None
    if match is None:
        return Verdict("FAIL", None)
    if match.group(1):
        return Verdict("PASS", 0)
    return Verdict("FAIL", int(match.group(2)))


def write(workdir: Path, verdict: Verdict, fingerprint: str, run_id: str | None) -> Path:
    """Write ``workdir/.consolidation/verdict.yml`` and return its path."""
    path = workdir / VERDICT_FILE
    data: dict[str, Any] = {"result": verdict.result, "incomplete": verdict.incomplete}
    if verdict.design_problems:
        data["design_problems"] = [dict(p) for p in verdict.design_problems]
    data.update(
        fingerprint=fingerprint,
        run_id=run_id,
        at=datetime.now(UTC).isoformat(timespec="seconds"),
    )
    atomic_write(path, yaml.safe_dump(data, sort_keys=False))
    return path


def from_text(text: str) -> Recorded | None:
    """A recorded verdict from ``verdict.yml``'s text, or None when it's malformed."""
    try:
        data: Any = yaml.safe_load(text)
    except yaml.YAMLError:
        return None
    if not isinstance(data, dict) or data.get("result") not in ("PASS", "FAIL"):
        return None
    fingerprint = data.get("fingerprint")
    if not isinstance(fingerprint, str) or not fingerprint:
        return None
    incomplete = data.get("incomplete")
    raw = data.get("design_problems")
    problems = tuple(
        {"id": str(p.get("id")), "problem": str(p.get("problem"))}
        for p in (raw if isinstance(raw, list) else [])
        if isinstance(p, dict)
    )
    verdict = Verdict(data["result"], incomplete if isinstance(incomplete, int) else None, problems)
    run_id, at = data.get("run_id"), data.get("at")
    return Recorded(
        verdict,
        fingerprint,
        str(run_id) if run_id is not None else None,
        str(at) if at is not None else None,
    )


def read_ref(root: Path, ref: str) -> Recorded | None:
    """The verdict committed on ``ref``, or None when it's missing or malformed."""
    folder = compat.docs_dir_on_ref(root, ref)  # a default branch still on .clarity/
    file = folder + VERDICT_FILE[len(compat.DIR) :]
    proc = git.run_git(root, "show", f"{ref}:{file}", check=False)
    if proc.returncode != 0:
        return None
    return from_text(proc.stdout)
