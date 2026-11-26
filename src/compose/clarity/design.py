"""The design summary: ``.clarity/design-summary.md``, written by the brainstorm phase.

A person approves it; clarity then accounts for every item in it. The file has a YAML front
matter (``status``, ``revision``, ``approved_by``, ``approved_at``) and a body of items, each a
list line starting with a bold ID such as ``- **G-1** ...``. IDs are never renumbered or
reused; a dropped item stays, marked ``(withdrawn: <reason>)``.

A summary is *approved* (:func:`is_approved`) when its front matter says ``status: approved``:
the skill's signal that the person agreed. It is *recorded* (:func:`is_recorded`) once compose
has also written ``approved_by`` and ``approved_at``, which only :func:`approve` does. Only a
recorded ``design-summary.md`` counts as the repo's approved summary. A revision of it is
worked on in ``design-summary.next.md`` so the recorded file stays intact until the new one is
approved. compose alone writes ``revision``, ``approved_by`` and ``approved_at``; the skill
only sets ``status``. Only the front matter is ever rewritten, the body is kept byte for byte.
"""

from __future__ import annotations

import os
import re
import shutil
import tempfile
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

import yaml

from compose.runner.errors import InputError

DESIGN_FILE = ".clarity/design-summary.md"
NEXT_FILE = ".clarity/design-summary.next.md"
PREFIXES = ("G", "N", "A", "C", "D", "O")
_KEYS = ("status", "revision", "approved_by", "approved_at")
_FRONT = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.DOTALL)
_ITEM = re.compile(r"^\s*-\s+\*\*([A-Z])-(\d+)\*\*\s*(.*)$")
_BOLD_LED = re.compile(r"^\s*-\s+\*\*(\S+?)\*\*")
_ID_ATTEMPT = re.compile(r"^[A-Za-z]{1,2}-?\d*$")
# an ID with punctuation inside the bold: **G-1:**, **G-1.**
_PUNCTUATED = re.compile(r"^[A-Za-z]{1,2}-?\d+[^\w\s*]+$")
# a bold ID on a list item with another marker: * **G-1**, + **G-1**, 1. **G-1**
_OTHER_MARKER = re.compile(r"^\s*(?:[*+]|\d+[.)])\s+\*\*(\S+?)\*\*")
_WITHDRAWN = re.compile(r"\(withdrawn:", re.IGNORECASE)


def _read(path: Path) -> str:
    """The file as UTF-8 text with its line endings untouched."""
    return path.read_bytes().decode("utf-8")


def _write(path: Path, text: str) -> None:
    """Write UTF-8 text byte for byte (no newline translation) via a temp file and rename."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(text.encode("utf-8"))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


@dataclass(frozen=True)
class Item:
    id: str
    text: str
    withdrawn: bool


@dataclass(frozen=True)
class Summary:
    status: Literal["draft", "approved"]
    revision: int
    approved_by: str | None
    approved_at: str | None
    items: tuple[Item, ...]

    @property
    def ids(self) -> list[str]:
        return [item.id for item in self.items]


def _front(text: str) -> tuple[dict[str, Any] | None, list[str]]:
    """The front matter's mapping (None when unusable) and its problems."""
    match = _FRONT.match(text)
    if match is None:
        return None, ["the front matter (--- ... ---) is missing"]
    try:
        data: Any = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return None, ["the front matter is not valid YAML"]
    if not isinstance(data, dict):
        return None, ["the front matter is not a mapping"]
    found = [f"the front matter has no {key}" for key in _KEYS if key not in data]
    if data.get("status") not in ("draft", "approved"):
        found.append("status must be draft or approved")
    revision = data.get("revision")
    if isinstance(revision, bool) or not isinstance(revision, int) or revision < 1:
        found.append("revision must be a whole number, 1 or more")
    return data, found


def _items(text: str) -> tuple[list[Item], list[str]]:
    found: list[str] = []
    items: list[Item] = []
    seen: set[str] = set()
    for line in text.splitlines():
        match = _ITEM.match(line)
        if match is None:
            found += _near_miss(line)
            continue
        letter, number, rest = match.groups()
        item_id = f"{letter}-{number}"
        if letter not in PREFIXES:
            found.append(f"{item_id} has an unknown prefix (use one of {', '.join(PREFIXES)})")
        elif item_id in seen:
            found.append(f"{item_id} is a duplicate ID")
        else:
            seen.add(item_id)
            items.append(Item(item_id, rest.strip(), _WITHDRAWN.search(rest) is not None))
    return items, found


def _near_miss(line: str) -> list[str]:
    """A line that isn't an item but looks meant as one: a malformed ID, punctuation inside
    the bold, or a list marker other than ``-``. Ordinary bold bullets are left alone."""
    other = _OTHER_MARKER.match(line)
    if other is not None:
        token = other.group(1)
        if _ID_ATTEMPT.match(token) or _PUNCTUATED.match(token):
            return [f"{token} is not on a '-' list item (write it like - **G-1** text)"]
        return []
    bold = _BOLD_LED.match(line)
    if bold is None:
        return []
    token = bold.group(1)
    if _ID_ATTEMPT.match(token):
        return [f"{token} is not a valid item ID (write it like G-1)"]
    if _PUNCTUATED.match(token):
        return [
            f"{token} is not a valid item ID (write it like G-1, with nothing else inside the bold)"
        ]
    return []


def _optional(value: Any) -> str | None:
    return None if value is None else str(value)


def parse(text: str) -> tuple[Summary | None, list[str]]:
    """The summary in ``text`` and its problems; no summary when the front matter is unusable."""
    data, found = _front(text)
    items, item_problems = _items(text)
    found += item_problems
    if data is None or any(key not in data for key in _KEYS):
        return None, found
    status, revision = data["status"], data["revision"]
    if status not in ("draft", "approved") or isinstance(revision, bool):
        return None, found
    if not isinstance(revision, int) or revision < 1:
        return None, found
    summary = Summary(
        status,
        revision,
        _optional(data["approved_by"]),
        _optional(data["approved_at"]),
        tuple(items),
    )
    return summary, found


def load(path: Path) -> Summary | None:
    """The summary in ``path``, or None when it's missing or unusable."""
    try:
        text = _read(path)
    except (OSError, UnicodeDecodeError):
        return None
    return parse(text)[0]


def problems(text: str, previous: Summary | None) -> list[str]:
    """Everything wrong with ``text``, including IDs of ``previous`` that have gone."""
    summary, found = parse(text)
    if previous is not None:
        now = {item.id for item in summary.items} if summary else {i.id for i in _items(text)[0]}
        found += [
            f"{item_id} was in revision {previous.revision} and is gone; "
            "mark it (withdrawn: <reason>) instead"
            for item_id in previous.ids
            if item_id not in now
        ]
    return found


def _recorded(workdir: Path) -> bool:
    return is_recorded(workdir / DESIGN_FILE)


def working_path(workdir: Path) -> Path:
    """The file a brainstorm works on: ``NEXT_FILE`` when ``DESIGN_FILE`` is recorded (a
    revision), else ``DESIGN_FILE`` (a first brainstorm, even one the skill marked approved)."""
    return workdir / (NEXT_FILE if _recorded(workdir) else DESIGN_FILE)


def prepare(workdir: Path) -> Path:
    """Get the working file ready for a conversation and return it."""
    path = working_path(workdir)
    if path.name == Path(NEXT_FILE).name and not path.exists():
        shutil.copyfile(workdir / DESIGN_FILE, path)
    if path.exists():
        set_draft(path)
    return path


def is_approved(path: Path) -> bool:
    """The front matter says ``status: approved`` (the skill's signal)."""
    summary = load(path)
    return summary is not None and summary.status == "approved"


def is_recorded(path: Path) -> bool:
    """Approved and compose has recorded it: ``approved_by`` and ``approved_at`` are set."""
    summary = load(path)
    return (
        summary is not None
        and summary.status == "approved"
        and bool(summary.approved_by)
        and bool(summary.approved_at)
    )


def _rewrite_front(text: str, changes: dict[str, Any]) -> str | None:
    """``text`` with ``changes`` applied to the front matter, the body untouched."""
    match = _FRONT.match(text)
    data, _ = _front(text)
    if match is None or data is None:
        return None
    data.update(changes)
    ordered = {key: data[key] for key in _KEYS if key in data}
    ordered.update({key: value for key, value in data.items() if key not in ordered})
    front = yaml.safe_dump(ordered, sort_keys=False)
    if "\r\n" in text[: match.end()]:
        front = front.replace("\n", "\r\n")
        return f"---\r\n{front}---\r\n{text[match.end() :]}"
    return f"---\n{front}---\n{text[match.end() :]}"


def set_draft(path: Path) -> None:
    """Set ``status: draft``; a file without usable front matter is left for the check."""
    try:
        text = _read(path)
    except (OSError, UnicodeDecodeError):
        return
    updated = _rewrite_front(text, {"status": "draft"})
    if updated is not None and updated != text:
        _write(path, updated)


def approve(workdir: Path, by: str, at: datetime) -> Summary:
    """Record the approval, promote a revision over the recorded file and return the result.

    It is a revision when ``DESIGN_FILE`` is recorded: ``NEXT_FILE`` is approved, replaces it
    and gets the next revision number. Otherwise ``DESIGN_FILE`` itself is approved as
    revision 1.
    """
    revising = _recorded(workdir)
    path = working_path(workdir)
    try:
        text = _read(path)
    except (OSError, UnicodeDecodeError) as exc:
        raise InputError(f"there is no design summary to approve at {path}") from exc
    current, _ = parse(text)
    if current is None:
        raise InputError(f"the design summary at {path} has unusable front matter")
    previous = load(workdir / DESIGN_FILE) if revising else None
    revision = previous.revision + 1 if previous is not None else 1
    updated = _rewrite_front(
        text,
        {
            "status": "approved",
            "revision": revision,
            "approved_by": by,
            "approved_at": at.isoformat(timespec="seconds"),
        },
    )
    assert updated is not None
    target = workdir / DESIGN_FILE
    _write(target, updated)
    if path != target:
        path.unlink()
    summary = load(target)
    assert summary is not None
    return summary


def brief(workdir: Path) -> dict[str, Any]:
    """What the approved-or-draft summary looks like, for the CLI, API and prompts."""
    summary = load(workdir / DESIGN_FILE)
    counts: Counter[str] = Counter()
    if summary is not None:
        counts.update(item.id[0] for item in summary.items if not item.withdrawn)
    return {
        "exists": summary is not None,
        "status": summary.status if summary else None,
        "revision": summary.revision if summary else None,
        "approved_by": summary.approved_by if summary else None,
        "approved_at": summary.approved_at if summary else None,
        "recorded": _recorded(workdir),
        "revising": (workdir / NEXT_FILE).exists(),
        "items": {prefix: counts[prefix] for prefix in PREFIXES},
    }
