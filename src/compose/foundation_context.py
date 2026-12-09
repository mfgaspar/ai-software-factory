"""Committed Foundation documents supplied to ordinary feature and bug work."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml

from compose.repos import files, git

MANIFEST = Path(__file__).parent / "assets" / "templates" / "fidelity" / "manifest.yml"
PURPOSES = frozenset({"specify", "clarify", "plan", "tasks", "implement", "analyze"})
MAX_DOCUMENT_CHARS = 16_000
_TOKEN = re.compile(r"[a-z0-9]+")
_GENERIC = frozenset(
    {
        "a", "an", "and", "are", "as", "at", "be", "by", "change", "changes", "for",
        "feature", "has", "in", "is", "it", "of", "on", "or", "project", "the", "this",
        "to", "when", "you",
    }
)
_ADR_PATH = re.compile(r"^decisions/ADR-\d+[^/]*\.md$")


@dataclass(frozen=True)
class FoundationDocument:
    path: str
    summary: str
    read_when: str
    content: str


def _manifest() -> dict[str, Any]:
    value = yaml.safe_load(MANIFEST.read_text(encoding="utf-8"))
    if not isinstance(value, dict) or not isinstance(value.get("documents"), dict):
        raise ValueError(f"{MANIFEST} has no documents mapping")
    return value


def _terms(text: str) -> set[str]:
    return {term for term in _TOKEN.findall(text.lower()) if term not in _GENERIC}


def _condition_matches(read_when: str, context: str) -> bool:
    return bool(_terms(read_when) & _terms(context))


def _include(metadata: dict[str, Any], purpose: str, context: str) -> bool:
    read_at = metadata.get("read_at", [])
    if not isinstance(read_at, list):
        return False
    if purpose in read_at:
        return True
    read_when = str(metadata.get("read_when") or "")
    return bool(read_when and context and _condition_matches(read_when, context))


def _read_document(
    root: Path, ref: str, relative: str, metadata: dict[str, Any]
) -> FoundationDocument | None:
    content = files.read_commit(
        root, ref, f".fidelity/{relative}", source="default_branch"
    )
    if content is None or content.binary or content.text is None:
        return None
    text = content.text
    if len(text) > MAX_DOCUMENT_CHARS:
        text = (
            text[:MAX_DOCUMENT_CHARS]
            + "\n\n[Excerpt truncated; request the complete committed document before "
            "relying on omitted content.]"
        )
    return FoundationDocument(
        path=relative,
        summary=str(metadata.get("summary") or ""),
        read_when=str(metadata.get("read_when") or ""),
        content=text,
    )


def read_foundation_context(
    repo_root: Path, purpose: str, context: str = ""
) -> list[FoundationDocument]:
    """Read relevant Foundation documents from the committed default branch only."""
    if purpose not in PURPOSES:
        raise ValueError(f"Unknown Foundation context purpose {purpose!r}")
    root = git.toplevel(repo_root)
    ref = git.default_branch(root)
    manifest = _manifest()
    documents: dict[str, dict[str, Any]] = manifest["documents"]
    selected: dict[str, dict[str, Any]] = {}
    for path, entry in documents.items():
        if not isinstance(entry, dict):
            continue
        metadata = entry.get("memory")
        if isinstance(metadata, dict) and _include(metadata, purpose, context):
            selected[path] = metadata

    memory = manifest.get("memory")
    if isinstance(memory, dict):
        ideas = memory.get("feature_ideas")
        if isinstance(ideas, dict) and _include(ideas, purpose, context):
            selected["feature-ideas.md"] = ideas
        adr = memory.get("adr")
        if isinstance(adr, dict) and _include(adr, purpose, context):
            tree = git.run_git(
                root, "ls-tree", "-r", "--name-only", ref, "--", ".fidelity/decisions"
            )
            for path in tree.stdout.splitlines():
                relative = path.removeprefix(".fidelity/")
                if _ADR_PATH.fullmatch(relative):
                    selected[relative] = adr

    found = []
    for relative, metadata in selected.items():
        try:
            clean = files.clean_path(f".fidelity/{relative}").removeprefix(".fidelity/")
        except files.FileError:
            continue
        document = _read_document(root, ref, clean, metadata)
        if document is not None:
            found.append(document)
    return sorted(found, key=lambda document: document.path)
