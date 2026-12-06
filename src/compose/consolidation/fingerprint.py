"""The consolidation fingerprint: one hash over the documents under ``.consolidation/``.

It covers every file there except compose's own bookkeeping (``verdict.yml``,
``questions.yml``, ``coverage.yml``), the design summary's revision in progress
(``design-summary.next.md``) and the skills' working files (``failures/brainstorming/``,
``prototypes/``). It's the sha256 of the sorted ``path\\0blobsha\\n`` lines, so a committed
tree (:func:`of_ref`) and a checked-out directory (:func:`of_dir`) with the same content give
the same value. Paths are hashed in their legacy ``.clarity/`` form and a checkout still on
``.clarity/`` is read as it is (:mod:`compose.consolidation.compat`), so the fingerprints
recorded before the rename keep describing the same documents.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from compose.consolidation import compat
from compose.repos import git

CONSOLIDATION_DIR = ".consolidation"
_EXCLUDED_FILES = (
    f"{CONSOLIDATION_DIR}/verdict.yml",
    f"{CONSOLIDATION_DIR}/questions.yml",
    f"{CONSOLIDATION_DIR}/coverage.yml",
    f"{CONSOLIDATION_DIR}/design-summary.next.md",
)
_EXCLUDED_DIRS = (
    f"{CONSOLIDATION_DIR}/failures/brainstorming/",
    f"{CONSOLIDATION_DIR}/prototypes/",
)


def _included(path: str) -> bool:
    path = compat.path(path)  # a legacy .clarity/ path counts as its .consolidation/ one
    return path not in _EXCLUDED_FILES and not path.startswith(_EXCLUDED_DIRS)


def _digest(entries: dict[str, str]) -> str:
    # paths are hashed in their legacy form, so fingerprints from before the rename still hold
    hashed = {compat.fingerprint_path(compat.path(path)): blob for path, blob in entries.items()}
    lines = "".join(f"{path}\0{blob}\n" for path, blob in sorted(hashed.items()))
    return hashlib.sha256(lines.encode()).hexdigest()


def of_ref(root: Path, ref: str) -> str:
    """The fingerprint of ``.consolidation/`` in the committed tree of ``ref``."""
    folder = compat.docs_dir_on_ref(root, ref)
    out = git.run_git(root, "ls-tree", "-r", "-z", ref, "--", folder).stdout
    entries = {}
    for record in filter(None, out.split("\0")):
        meta, path = record.split("\t", 1)
        if _included(path):
            entries[path] = meta.split()[2]
    return _digest(entries)


def of_dir(root: Path) -> str:
    """The fingerprint of ``root/.consolidation`` as it is on disk (ignored files left out)."""
    out = git.run_git(
        root,
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        compat.docs_dir(root),
    ).stdout
    paths = sorted({p for p in out.split("\0") if p and _included(p) and (root / p).is_file()})
    if not paths:
        return _digest({})
    blobs = git.run_git(root, "hash-object", "--stdin-paths", input_="\n".join(paths)).stdout
    return _digest(dict(zip(paths, blobs.split(), strict=True)))
