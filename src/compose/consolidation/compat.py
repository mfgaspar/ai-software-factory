"""Reading what compose wrote before Clarity became Fidelity Consolidation.

Until this release the foundation feature was called Clarity (``clarity``: the ``.clarity/``
folder, the ``clarity`` branch and worktree, the ``clarity`` and ``clarity-validate``
workflows, the ``type: clarity`` step, the ``clarity-*`` skills, ``compose clarity``,
``/repos/{repo}/clarity*``) and its first phase Brainstorm (``brainstorm``,
``brainstorm-check``, ``compose brainstorm``, ``/repos/{repo}/brainstorm*``). They are now
``consolidation`` and ``brainstorming``. Every legacy name compose still reads or answers to
is here, so the tolerance has one home:

* run definitions, events and inputs saved by older runs are upgraded as they are read
  (:func:`upgrade_definition`, :func:`upgrade_event`, :data:`RETIRED_INPUTS`);
* the ``clarity:`` section of ``config.yml`` is read as ``consolidation:``
  (:func:`upgrade_config`);
* a repo's ``clarity`` branch, its worktree and the ``.clarity/`` folder on it are renamed
  the first time compose uses them (:func:`migrate_branch`, :func:`migrate_worktree`); a
  default branch that still has ``.clarity/`` (not merged since) is read as it is
  (:func:`docs_dir`, :func:`docs_dir_on_ref`, :func:`on_disk`);
* fingerprints hash document paths in their legacy ``.clarity/`` form
  (:func:`fingerprint_path`), so the verdicts, constitutions and memory indexes recorded
  before the rename still describe the same documents;
* the validator's ``CLARITY:`` verdict line is still understood (:data:`VERDICT_PREFIXES`);
* the database rows are rewritten once by migration ``0015_fidelity_consolidation.sql``;
* the old API paths and CLI commands stay as deprecated aliases (:func:`add_legacy_routes`,
  ``compose.cli.app``).
"""

from __future__ import annotations

import logging
import os
import re
import shutil
from collections.abc import Callable
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from fastapi import FastAPI

log = logging.getLogger(__name__)

DIR = ".consolidation"
LEGACY_DIR = ".clarity"
FAILURES = "failures/brainstorming"
LEGACY_FAILURES = "failures/brainstorm"
LEGACY_BRANCH = "clarity"  # the default branch, and the worktree's folder name, before
LEGACY_CONFIG_SECTION = "clarity"
LEGACY_TEMPLATES = (Path(".compose") / "templates" / "clarity",)
LEGACY_GUIDE = Path(".compose") / "templates" / "compose" / "clarity.md"

WORKFLOW_IDS = {
    "clarity": "consolidation",
    "clarity-validate": "consolidation-validate",
    "brainstorm": "brainstorming",
    "brainstorm-check": "brainstorming-check",
}
STEP_TYPES = {"clarity": "consolidation"}
PHASES = {"brainstorm": "brainstorming", "fidelity_review": "fidelity_consolidation"}
SOURCES = {"brainstorm": "brainstorming"}
# inputs older brainstorming runs were started with, which the workflow no longer takes
RETIRED_INPUTS = frozenset(
    {"then_clarity", "clarity_mode", "then_consolidation", "consolidation_mode"}
)
# the validator's verdict line: ``CONSOLIDATION: PASS``, or the legacy ``CLARITY: PASS``
VERDICT_PREFIXES = ("CONSOLIDATION", "CLARITY")
# (legacy, current) CLI command groups, kept as hidden aliases
CLI_ALIASES = (("clarity", "consolidation"), ("brainstorm", "brainstorming"))
# (legacy, current) API path segments under /repos/{repo}/, kept as deprecated aliases
ROUTE_ALIASES = (("/clarity", "/consolidation"), ("/brainstorm", "/brainstorming"))

_WORD = re.compile(r"brainstorm(?!ing)|clarity")


def rename(name: str) -> str:
    """A legacy name in its current form: ``clarity`` -> ``consolidation``, ``brainstorm``
    -> ``brainstorming`` (``clarity-failure-brainstorm`` ->
    ``consolidation-failure-brainstorming``)."""
    return _WORD.sub(
        lambda m: "consolidation" if m.group(0) == "clarity" else "brainstorming", name
    )


def workflow_id(value: str) -> str:
    return WORKFLOW_IDS.get(value, value)


def skill(name: str) -> str:
    """A shipped skill's current name (``clarity-validate`` -> ``consolidation-validate``)."""
    if name == "clarity" or name.startswith("clarity-"):
        return rename(name)
    return name


def path(value: str) -> str:
    """A repo-relative path under the legacy ``.clarity/`` in its current place."""
    if value != LEGACY_DIR and not value.startswith(f"{LEGACY_DIR}/"):
        return value
    rest = value[len(LEGACY_DIR) :]
    if rest.startswith(f"/{LEGACY_FAILURES}/") or rest == f"/{LEGACY_FAILURES}":
        rest = f"/{FAILURES}" + rest[len(LEGACY_FAILURES) + 1 :]
    return DIR + rest


def _tool(rule: str) -> str:
    """An ``allowed_tools`` rule naming the legacy CLI (``Bash(compose clarity check:*)``)."""
    for legacy, current in CLI_ALIASES:
        rule = rule.replace(f"compose {legacy} ", f"compose {current} ")
    return rule.replace(f"{LEGACY_DIR}/", f"{DIR}/")


def _upgrade_step(step: dict[str, Any]) -> None:
    kind = step.get("type")
    if isinstance(kind, str) and kind in STEP_TYPES:
        step["type"] = STEP_TYPES[kind]
    command = step.get("command")
    if isinstance(command, str):
        step["command"] = skill(command)
    file = step.get("file")
    if isinstance(file, str):
        step["file"] = path(file)
    options = step.get("engine_options")
    if isinstance(options, dict) and isinstance(options.get("allowed_tools"), list):
        options["allowed_tools"] = [
            _tool(t) if isinstance(t, str) else t for t in options["allowed_tools"]
        ]


def _walk(node: Any) -> None:
    if isinstance(node, list):
        for item in node:
            _walk(item)
    elif isinstance(node, dict):
        if "id" in node and ("type" in node or "command" in node):
            _upgrade_step(node)
        for value in node.values():
            if isinstance(value, list | dict):
                _walk(value)


def upgrade_definition(data: dict[str, Any]) -> dict[str, Any]:
    """A workflow definition (as parsed YAML) with legacy names in their current form: the
    built-in workflow ids, ``type: clarity`` steps, ``clarity-*`` skills, ``.clarity/`` files
    and the legacy CLI in ``allowed_tools``. Run folders keep the definition a run started
    with, so this is how an older run still loads, resumes and shows. Changes ``data``."""
    meta = data.get("workflow")
    if isinstance(meta, dict) and isinstance(meta.get("id"), str):
        meta["id"] = workflow_id(meta["id"])
    for key in ("steps", "hooks"):
        if key in data:
            _walk(data[key])
    return data


_EVENT_PREFIXES = (("clarity_", "consolidation_"), ("brainstorm_", "brainstorming_"))


def upgrade_event(event: dict[str, Any]) -> dict[str, Any]:
    """A logged run event with legacy names in their current form (``clarity_verdict`` ->
    ``consolidation_verdict``, ``step_type: clarity``, workflow ids). Changes ``event``."""
    kind = event.get("type")
    if isinstance(kind, str):
        for legacy, current in _EVENT_PREFIXES:
            if kind.startswith(legacy):
                event["type"] = current + kind[len(legacy) :]
                break
    for key in ("workflow", "workflow_id"):
        value = event.get(key)
        if isinstance(value, str):
            event[key] = workflow_id(value)
    step_type = event.get("step_type")
    if isinstance(step_type, str):
        event["step_type"] = STEP_TYPES.get(step_type, step_type)
    return event


def upgrade_config(data: dict[str, Any]) -> dict[str, Any]:
    """``config.yml`` with the legacy ``clarity:`` section read as ``consolidation:`` (the
    current one wins when both are there). Changes ``data``."""
    if LEGACY_CONFIG_SECTION in data:
        legacy = data.pop(LEGACY_CONFIG_SECTION)
        if "consolidation" in data:
            log.warning(
                "config.yml has consolidation: and the legacy clarity:; using consolidation:"
            )
        else:
            data["consolidation"] = legacy
    return data


def phase(value: str) -> str:
    return PHASES.get(value, value)


# ------------------------------------------------------------------ reading the documents


def docs_dir(root: Path) -> str:
    """The documents folder under ``root``: ``.consolidation``, or the legacy ``.clarity``
    when only that one is there (a checkout not migrated or merged since the rename)."""
    if not (root / DIR).exists() and (root / LEGACY_DIR).is_dir():
        return LEGACY_DIR
    return DIR


def on_disk(root: Path, relative: str) -> Path:
    """``root / relative`` for a path under ``.consolidation/``, in the legacy folder when
    that is the one ``root`` has."""
    if docs_dir(root) == LEGACY_DIR and (relative == DIR or relative.startswith(f"{DIR}/")):
        return root / (LEGACY_DIR + relative[len(DIR) :])
    return root / relative


def docs_dir_on_ref(root: Path, ref: str) -> str:
    """The documents folder committed on ``ref``, as :func:`docs_dir` for a checkout."""
    from compose.repos import git

    for name in (DIR, LEGACY_DIR):
        proc = git.run_git(root, "ls-tree", "--name-only", ref, "--", name, check=False)
        if proc.returncode == 0 and proc.stdout.strip():
            return name
    return DIR


def fingerprint_path(relative: str) -> str:
    """A document path as the fingerprint hashes it: in its legacy ``.clarity/`` form, so a
    fingerprint recorded before the rename (in a verdict, the constitution or the memory
    index) still matches the same documents in either folder."""
    for name in (DIR, LEGACY_DIR):
        if relative.startswith(f"{name}/"):
            return LEGACY_DIR + relative[len(name) :]
    return relative


def branch_ref(repo_path: Path, branch: str) -> str:
    """``branch``, or the legacy ``clarity`` branch when that one stands in for the default
    ``consolidation`` branch (not renamed yet: compose hasn't worked in the repo since)."""
    from compose.repos import git

    if (
        branch == "consolidation"
        and not git.branch_exists(repo_path, branch)
        and git.branch_exists(repo_path, LEGACY_BRANCH)
    ):
        return LEGACY_BRANCH
    return branch


# ------------------------------------------------------------------ migrating a repo


def migrate_branch(repo_path: Path, worktrees: Path, branch: str) -> None:
    """Rename the legacy ``clarity`` branch to ``branch`` (when that is the default name and
    doesn't exist yet) and move the legacy worktree folder ``worktrees/clarity`` to
    ``worktrees/consolidation``. Never clobbers; safe to repeat."""
    from compose.repos import git

    if branch_ref(repo_path, branch) == LEGACY_BRANCH:
        git.git(repo_path, "branch", "-m", LEGACY_BRANCH, branch)
        log.info("renamed branch %s to %s in %s", LEGACY_BRANCH, branch, repo_path)
    old, new = worktrees / LEGACY_BRANCH, worktrees / "consolidation"
    if old.is_dir() and not new.exists():
        git.worktree_prune(repo_path)
        if any(wt.path == old.resolve() for wt in git.worktree_list(repo_path)):
            git.git(repo_path, "worktree", "move", str(old), str(new))
        else:
            os.rename(old, new)
        log.info("moved worktree %s to %s", old, new)


def _move(src: Path, dest: Path) -> bool:
    if not src.is_dir() or dest.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    os.rename(src, dest)
    return True


def migrate_checkout(workdir: Path) -> bool:
    """Rename ``.clarity/`` to ``.consolidation/`` (and its ``failures/brainstorm/`` to
    ``failures/brainstorming/``) in the consolidation worktree ``workdir`` and commit the
    rename there. A folder that is already in place is left alone, so is a ``.clarity/``
    next to an existing ``.consolidation/`` (nothing is overwritten). Returns whether it
    moved anything."""
    from compose.repos import git

    moved = _move(workdir / LEGACY_DIR, workdir / DIR)
    moved = _move(workdir / DIR / LEGACY_FAILURES, workdir / DIR / FAILURES) or moved
    if not moved:
        if (workdir / LEGACY_DIR).is_dir():
            log.warning(
                "%s has both %s and %s; left %s as it is", workdir, DIR, LEGACY_DIR, LEGACY_DIR
            )
        return False
    if git.is_work_tree(workdir):
        paths = [LEGACY_DIR, DIR]
        git.git(workdir, "add", "-A", "--", *paths)
        if git.run_git(
            workdir, "diff", "--cached", "--quiet", "--", *paths, check=False
        ).returncode:
            git.git(
                workdir, "commit", "--quiet", "--no-verify", "-m",
                "Rename .clarity/ to .consolidation/ (Fidelity Consolidation)", "--", *paths,
            )  # fmt: skip
    log.info("renamed %s to %s in %s", LEGACY_DIR, DIR, workdir)
    return True


def migrate_repo(repo_path: Path, worktrees: Path, branch: str) -> None:
    """:func:`migrate_branch`, then :func:`migrate_checkout` in the worktree. Logs and goes on
    on failure: compose then reads the legacy names as they are."""
    try:
        migrate_branch(repo_path, worktrees, branch)
        worktree = worktrees / "consolidation"
        if worktree.is_dir():
            migrate_checkout(worktree)
    except Exception:
        log.exception("could not migrate %s from Clarity to Fidelity Consolidation", repo_path)


def remove_legacy_installs(path: Path, skills_dir: Path, shipped: list[str]) -> None:
    """Remove the copies compose installed under their legacy names (``.claude/skills/
    clarity-*``, ``.compose/templates/clarity/``): only the shipped ones, and only when the
    repo doesn't track them."""
    from compose.repos import git

    legacy_names = {
        n.replace("consolidation", "clarity").replace("brainstorming", "brainstorm")
        for n in shipped
        if n.startswith("consolidation")
    }
    targets = [skills_dir / n for n in sorted(legacy_names)]
    targets += [*LEGACY_TEMPLATES, LEGACY_GUIDE]
    for rel in targets:
        full = path / rel
        if not full.exists():
            continue
        if git.is_work_tree(path) and git.is_tracked(path, str(rel)):
            continue
        if full.is_dir():
            shutil.rmtree(full)
        else:
            full.unlink()


# ------------------------------------------------------------------ API


def add_legacy_routes(app: FastAPI) -> None:
    """Answer the legacy ``/repos/{repo}/clarity*`` and ``/repos/{repo}/brainstorm*`` paths
    with the same handlers as ``/consolidation*`` and ``/brainstorming*``, marked deprecated."""
    from fastapi.routing import APIRoute

    for route in list(app.router.routes):
        if not isinstance(route, APIRoute):
            continue
        for legacy, current in ROUTE_ALIASES:
            prefix = "/repos/{repo}" + current
            if route.path != prefix and not route.path.startswith(prefix + "/"):
                continue
            app.router.add_api_route(
                "/repos/{repo}" + legacy + route.path[len(prefix) :],
                route.endpoint,
                methods=sorted(route.methods or ()),
                response_model=route.response_model,
                status_code=route.status_code,
                tags=[rename_back(t) for t in (route.tags or [])],
                dependencies=route.dependencies,
                summary=route.summary,
                description=route.description,
                responses=route.responses,
                deprecated=True,
                name=f"{route.name}_legacy",
                response_class=route.response_class,
            )


def rename_back(name: Any) -> Any:
    """An API tag's legacy form, so the aliases group apart from the current routes."""
    if not isinstance(name, str):
        return name
    return name.replace("consolidation", "clarity").replace("brainstorming", "brainstorm")


def deprecation_note(legacy: str, current: str) -> Callable[[], None]:
    """A CLI group callback printing a one-line deprecation note to stderr."""

    def note() -> None:
        import typer

        typer.echo(f"compose {legacy} is deprecated; use compose {current}.", err=True)

    note.__doc__ = f"Deprecated: use compose {current}."
    return note
