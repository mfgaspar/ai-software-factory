"""``.consolidation/coverage.yml``: how each area of the foundation stands, and the checks on it.

The manifest gives every document a list of areas, each with an ``ask`` rule (``person`` or
``default``). In their unattended phases the consolidation skills rate every area as settled,
inferred, needs-person or not-applicable, and raise a gap or conflict question only from an
area that needs a person. Skills write the file; compose only reads it. :func:`check` lists
what is wrong with the record and the questions raised from it, in plain words, so a run
that skipped the scan is visible. Its ``design:`` section accounts for every item of an
approved design summary; :func:`design_problems` lists the items it doesn't, and those block
the verdict. Nothing here calls a model.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml

from compose.consolidation import design, questions
from compose.consolidation import manifest as manifests
from compose.consolidation.questions import Question
from compose.runner.errors import InputError

COVERAGE_FILE = "coverage.yml"
STATUSES = ("settled", "inferred", "needs-person", "not-applicable")
ASK_RULES = ("person", "default")
RAISED_KINDS = ("gap", "conflict")
DEFAULT_CAP = 10
MISSING = f"no coverage record (.consolidation/{COVERAGE_FILE})"


@dataclass(frozen=True)
class Area:
    id: str  # "<document>#<area id>"
    document: str
    ask: str
    multiple: bool = False


@dataclass(frozen=True)
class Entry:
    area: str
    status: str = ""
    basis: str = ""
    questions: tuple[str, ...] = ()
    round: int = 1


@dataclass(frozen=True)
class DesignEntry:
    """How one design summary item is accounted for in the coverage record."""

    id: str
    covered_by: tuple[str, ...] = ()  # areas or documents
    questions: tuple[str, ...] = ()  # raised, not yet settled
    not_applicable: str | None = None  # the reason


@dataclass(frozen=True)
class DesignCoverage:
    """The record's ``design:`` section: the summary revision it accounts for, and its items."""

    revision: int | None
    items: dict[str, DesignEntry] = field(default_factory=dict)


@dataclass(frozen=True)
class Coverage:
    entries: dict[str, Entry] = field(default_factory=dict)
    documents: dict[str, str] = field(default_factory=dict)
    exists: bool = False
    design: DesignCoverage | None = None


@dataclass(frozen=True)
class Effective:
    """The areas of the effective manifest, in priority order, and what bounds them."""

    areas: list[Area]
    documents: list[str]
    cap: int
    problems: list[str] = field(default_factory=list)  # config entries that don't fit


def slug(text: str) -> str:
    """``Non-functional requirements`` -> ``non-functional-requirements``."""
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def _names(value: object) -> list[str]:
    return [str(v) for v in value] if isinstance(value, list) else []


def _order(paths: Iterable[str], walk_order: list[str], custom: dict[str, Any]) -> list[str]:
    """Shipped documents in walk order; a custom one after its ``walk_after``, else last."""
    chosen = set(paths)
    ordered = [p for p in walk_order if p in chosen]
    for path in sorted(chosen - set(ordered)):
        entry = custom.get(path)
        after = entry.get("walk_after") if isinstance(entry, dict) else None
        index = ordered.index(after) + 1 if after in ordered else len(ordered)
        ordered.insert(index, path)
    return ordered


def _areas_of(path: str, entry: object, problems: list[str]) -> list[Area]:
    """A document's declared areas, or one ``default`` area per required section."""
    spec = entry if isinstance(entry, dict) else {}
    declared = spec.get("areas")
    if not isinstance(declared, list) or not declared:
        return [
            Area(f"{path}#{slug(section)}", path, "default")
            for section in _names(spec.get("required_sections"))
        ]
    areas = []
    for item in declared:
        if not isinstance(item, dict) or not item.get("id"):
            problems.append(f"{path}: an area has no id")
            continue
        ask = str(item.get("ask") or "default")
        if ask not in ASK_RULES:
            problems.append(f"{path}#{item['id']}: ask must be person or default, not {ask!r}")
            ask = "default"
        areas.append(Area(f"{path}#{item['id']}", path, ask, bool(item.get("multiple"))))
    return areas


def effective(consolidation: Path) -> Effective:
    """The areas of the effective manifest: the shipped one with the project's config applied.

    Documents the config marks not applicable stay in (their areas are expected as
    ``not-applicable``); documents it removes from the mandatory set do not.
    """
    manifest, config = manifests.load(consolidation, InputError)
    shipped: dict[str, Any] = manifest.get("documents") or {}
    raw_custom = config.get("documents")
    custom: dict[str, Any] = raw_custom if isinstance(raw_custom, dict) else {}
    raw_mandatory = config.get("mandatory")
    mandatory: dict[str, Any] = raw_mandatory if isinstance(raw_mandatory, dict) else {}
    removed = set(_names(mandatory.get("remove")))
    added = _names(mandatory.get("add"))
    problems: list[str] = []

    chosen = {
        path
        for path, entry in shipped.items()
        if isinstance(entry, dict) and entry.get("mandatory", True) and path not in removed
    }
    for path in added:
        if path in shipped or path in custom:
            chosen.add(path)
        else:
            problems.append(f"config mandatory.add names an unknown document: {path}")
    documents = _order(chosen, _names(manifest.get("walk_order")), custom)

    areas: list[Area] = []
    for path in documents:
        entry = custom[path] if path in custom else shipped.get(path)
        areas.extend(_areas_of(path, entry, problems))

    overrides = config.get("areas")
    if isinstance(overrides, dict):
        by_id = {area.id: index for index, area in enumerate(areas)}
        for name, change in overrides.items():
            ask = change.get("ask") if isinstance(change, dict) else None
            if str(name) not in by_id:
                problems.append(f"config areas names an unknown area: {name}")
            elif ask not in ASK_RULES:
                problems.append(f"config areas {name}: ask must be person or default")
            else:
                index = by_id[str(name)]
                old = areas[index]
                areas[index] = Area(old.id, old.document, str(ask), old.multiple)
    elif overrides is not None:
        problems.append("config areas must be a mapping")

    cap = manifest.get("question_cap")
    return Effective(areas, documents, cap if isinstance(cap, int) else DEFAULT_CAP, problems)


def _strings(path: Path, where: str, key: str, value: object) -> tuple[str, ...]:
    """A string or a list of strings, as a tuple."""
    if value is None:
        return ()
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        raise InputError(f"{path}: {where}: `{key}` must be a list")
    return tuple(str(v) for v in value)


def _design(path: Path, raw: object) -> DesignCoverage | None:
    """The ``design:`` section, or None when there is none."""
    if raw is None:
        return None
    if not isinstance(raw, dict):
        raise InputError(f"{path}: `design` must be a mapping with `revision` and `items`")
    revision = raw.get("revision")
    items = raw.get("items") or []
    if not isinstance(items, list):
        raise InputError(f"{path}: `design.items` must be a list")
    found: dict[str, DesignEntry] = {}
    for index, item in enumerate(items):
        if not isinstance(item, dict) or not item.get("id"):
            raise InputError(f"{path}: design entry #{index + 1} has no `id`")
        item_id = str(item["id"])
        where = f"design {item_id}"
        reason = str(item.get("not_applicable") or "").strip()
        found[item_id] = DesignEntry(
            id=item_id,
            covered_by=_strings(path, where, "covered_by", item.get("covered_by")),
            questions=_strings(path, where, "questions", item.get("questions")),
            not_applicable=reason or None,
        )
    whole = isinstance(revision, int) and not isinstance(revision, bool)
    return DesignCoverage(revision if whole else None, found)


def load(path: Path) -> Coverage:
    """The record in ``path`` (an empty one when the file doesn't exist)."""
    if not path.is_file():
        return Coverage()
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise InputError(f"{path}: not valid YAML: {exc}") from exc
    if data is None:
        data = {}
    if not isinstance(data, dict):
        raise InputError(f"{path}: expected a mapping with an `areas` list")
    raw = data.get("areas") or []
    if not isinstance(raw, list):
        raise InputError(f"{path}: `areas` must be a list")
    entries: dict[str, Entry] = {}
    for index, item in enumerate(raw):
        if not isinstance(item, dict) or not item.get("area"):
            raise InputError(f"{path}: entry #{index + 1} has no `area`")
        asked = item.get("questions") or []
        if isinstance(asked, str):
            asked = [asked]
        if not isinstance(asked, list):
            raise InputError(f"{path}: {item['area']}: `questions` must be a list")
        number = item.get("round")
        entries[str(item["area"])] = Entry(
            area=str(item["area"]),
            status=str(item.get("status") or ""),
            basis=str(item.get("basis") or "").strip(),
            questions=tuple(str(q) for q in asked),
            round=number if isinstance(number, int) else 1,
        )
    hashes = data.get("documents") or {}
    if not isinstance(hashes, dict):
        raise InputError(f"{path}: `documents` must be a mapping of document to body hash")
    documents = {str(k): str(v) for k, v in hashes.items() if v}
    return Coverage(entries, documents, exists=True, design=_design(path, data.get("design")))


# ---------------------------------------------------------------------- the rules


def _raised(asked: Iterable[Question]) -> list[Question]:
    return [q for q in asked if q.kind in RAISED_KINDS]


def _pending(asked: Iterable[Question]) -> list[Question]:
    return [q for q in _raised(asked) if q.is_pending]


def entries_match_areas(areas: list[Area], record: Coverage) -> list[str]:
    known = {area.id for area in areas}
    missing = [
        f"{area.id}: no entry in the coverage record"
        for area in areas
        if area.id not in record.entries
    ]
    unknown = [
        f"{name}: not an area of this project" for name in record.entries if name not in known
    ]
    return missing + unknown


def entries_are_well_formed(record: Coverage) -> list[str]:
    problems = []
    for entry in record.entries.values():
        if entry.status not in STATUSES:
            choices = ", ".join(STATUSES)
            problems.append(f"{entry.area}: status {entry.status!r} is not one of {choices}")
        elif entry.status in ("settled", "inferred") and not entry.basis:
            problems.append(f"{entry.area}: {entry.status} without a basis")
    return problems


def default_areas_are_not_asked(
    areas: list[Area], record: Coverage, asked: list[Question]
) -> list[str]:
    conflicts = {q.id for q in asked if q.kind == "conflict" and q.is_pending}
    problems = []
    for area in areas:
        entry = record.entries.get(area.id)
        if area.ask != "default" or entry is None or entry.status != "needs-person":
            continue
        if not conflicts.intersection(entry.questions):
            problems.append(
                f"{area.id}: a default area is never asked about; fill it and mark it "
                "inferred (it needs a person only while a conflict question is pending)"
            )
    return problems


def questions_name_open_areas(
    areas: list[Area], record: Coverage, asked: list[Question]
) -> list[str]:
    known = {area.id for area in areas}
    problems = []
    for q in _pending(asked):
        if not q.area:
            problems.append(f"{q.id}: a {q.kind} question must name its area")
        elif q.area not in known:
            problems.append(f"{q.id}: names an unknown area: {q.area}")
        else:
            entry = record.entries.get(q.area)
            if entry is not None and entry.status != "needs-person":
                problems.append(
                    f"{q.id}: asks about {q.area}, which is {entry.status}, not needs-person"
                )
    return problems


def one_question_per_area(areas: list[Area], asked: list[Question]) -> list[str]:
    multiple = {area.id for area in areas if area.multiple}
    by_area: dict[str, list[str]] = {}
    for q in _pending(asked):
        if q.area and q.area not in multiple:
            by_area.setdefault(q.area, []).append(q.id)
    return [
        f"{area}: {len(ids)} pending questions ({', '.join(ids)}); an area has one"
        for area, ids in by_area.items()
        if len(ids) > 1
    ]


def rounds_stay_under_the_cap(asked: list[Question], cap: int) -> list[str]:
    """Counts every question raised with an area in a round, answered or not."""
    rounds = Counter(q.round for q in _raised(asked) if q.area and not q.obsolete)
    return [
        f"round {number}: {count} gap and conflict questions raised; the cap is {cap}"
        for number, count in sorted(rounds.items())
        if count > cap
    ]


def listed_questions_exist(record: Coverage, asked: list[Question]) -> list[str]:
    ids = {q.id for q in asked}
    return [
        f"{entry.area}: lists {qid}, which is not in questions.yml"
        for entry in record.entries.values()
        for qid in entry.questions
        if qid not in ids
    ]


def documents_have_hashes(consolidation: Path, documents: list[str], record: Coverage) -> list[str]:
    return [
        f"{path}: no body hash under `documents` in the coverage record"
        for path in documents
        if (consolidation / path).is_file() and path not in record.documents
    ]


# compose's own files under .consolidation/: never coverage for a design item
BOOKKEEPING = (
    Path(design.DESIGN_FILE).name,
    Path(design.NEXT_FILE).name,
    COVERAGE_FILE,
    questions.QUESTIONS_FILE,
    "verdict.yml",
)


def _document(consolidation: Path, target: str) -> Path | None:
    """``target`` resolved under ``consolidation``, or None when it can't be or lands outside it."""
    try:
        root = consolidation.resolve()
        path = (consolidation / target).resolve()
    except (OSError, ValueError):  # e.g. a null byte in the target
        return None
    return path if path.is_relative_to(root) else None


def _target_problem(consolidation: Path, target: str, areas: set[str]) -> str | None:
    """Why ``target`` doesn't cover an item: an anchored one must be an area of the manifest,
    any other a document file under ``.consolidation/`` that isn't compose's bookkeeping."""
    missing = f"covered_by {target} does not exist"
    if "#" in target:
        return None if target in areas else missing
    path = _document(consolidation, target) if target else None
    try:
        exists = path is not None and path.is_file()
    except (OSError, ValueError):
        exists = False
    if not exists:
        return missing
    assert path is not None
    if path.parent == consolidation.resolve() and path.name in BOOKKEEPING:
        return f"covered_by {target} is compose bookkeeping, not a consolidation document"
    return None


def _entry_problems(
    consolidation: Path, entry: DesignEntry, areas: set[str], asked: set[str]
) -> list[str]:
    found = [
        problem
        for target in entry.covered_by
        if (problem := _target_problem(consolidation, target, areas)) is not None
    ]
    found += [f"question {qid} does not exist" for qid in entry.questions if qid not in asked]
    if not (entry.covered_by or entry.questions or entry.not_applicable):
        found.append("entry has none of covered_by, questions, not_applicable")
    elif entry.questions and not (entry.covered_by or entry.not_applicable):
        found.append(f"only raised as questions ({', '.join(entry.questions)}); not yet covered")
    return found


def design_problems(consolidation: Path) -> list[dict[str, str]]:
    """Every approved design summary item the coverage record doesn't account for.

    Each is ``{id, problem}``; ``id`` is ``"-"`` for a problem with the record as a whole.
    Empty when there is no recorded approved summary (``design.is_recorded``). Withdrawn
    items need no entry, and entries for IDs not in the summary are ignored.
    """
    path = consolidation / Path(design.DESIGN_FILE).name  # either folder name
    if not design.is_recorded(path):
        return []
    summary = design.load(path)
    assert summary is not None
    try:
        record = load(consolidation / COVERAGE_FILE)
        areas = {area.id for area in effective(consolidation).areas}
        asked = {q.id for q in questions.load(consolidation / questions.QUESTIONS_FILE)}
    except InputError as exc:
        return [{"id": "-", "problem": str(exc)}]
    section = record.design or DesignCoverage(None)
    found: list[dict[str, str]] = []
    if section.revision != summary.revision:
        got = "none" if section.revision is None else section.revision
        found.append(
            {
                "id": "-",
                "problem": f"coverage.yml design accounts for revision {got}; "
                f"the summary is revision {summary.revision}",
            }
        )
    for item in summary.items:
        if item.withdrawn:
            continue
        entry = section.items.get(item.id)
        if entry is None:
            found.append({"id": item.id, "problem": "no entry in coverage.yml design"})
            continue
        found += [
            {"id": item.id, "problem": problem}
            for problem in _entry_problems(consolidation, entry, areas, asked)
        ]
    return found


def check(consolidation: Path) -> list[str]:
    """What is wrong with ``consolidation``'s coverage record and its pending questions.

    Empty when all is well. Answered, obsolete and applied questions are never checked, so
    files written before areas existed pass.
    """
    try:
        found = effective(consolidation)
        record = load(consolidation / COVERAGE_FILE)
        asked = questions.load(consolidation / questions.QUESTIONS_FILE)
    except InputError as exc:
        return [str(exc)]
    if not record.exists:
        return [MISSING]
    return [
        *found.problems,
        *entries_match_areas(found.areas, record),
        *entries_are_well_formed(record),
        *default_areas_are_not_asked(found.areas, record, asked),
        *questions_name_open_areas(found.areas, record, asked),
        *one_question_per_area(found.areas, asked),
        *rounds_stay_under_the_cap(asked, found.cap),
        *listed_questions_exist(record, asked),
        *documents_have_hashes(consolidation, found.documents, record),
        *(f"design: {p['id']}: {p['problem']}" for p in design_problems(consolidation)),
    ]


def counts(consolidation: Path) -> dict[str, int] | None:
    """Entries per status, or None when there is no record (or it can't be read)."""
    try:
        record = load(consolidation / COVERAGE_FILE)
    except InputError:
        return None
    if not record.exists:
        return None
    found = Counter(entry.status for entry in record.entries.values())
    return {status: found.get(status, 0) for status in STATUSES}


def counts_line(found: dict[str, int]) -> str:
    """``Areas: 31 settled, 18 inferred, 4 need a person, 2 not applicable``."""
    return (
        f"Areas: {found['settled']} settled, {found['inferred']} inferred, "
        f"{found['needs-person']} need a person, {found['not-applicable']} not applicable"
    )
