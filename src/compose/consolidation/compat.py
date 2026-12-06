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
  by :func:`migrate_repo` (:func:`migrate_branch`, :func:`migrate_checkout`,
  :func:`move_worktree`) when the server starts or a foundation run is about to start, never
  while a run works there; the worktree folder stays where it is while a paused run needs it
  (:func:`worktree_dir`); paths stored in an older run's state are upgraded as it loads
  (:func:`upgrade_state`); a default branch that still has ``.clarity/`` (not merged
  since) is read as it is (:func:`docs_dir`, :func:`docs_dir_on_ref`, :func:`on_disk`);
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


def _builtin_copy(node: Any) -> bool:
    """Whether a definition has a step only compose's built-in workflows may have (``type:
    clarity`` or ``type: conversation``): the copy of a built-in a run folder keeps. A
    workflow of a person's own that happens to be called ``clarity`` keeps its id."""
    if isinstance(node, list):
        return any(_builtin_copy(item) for item in node)
    if isinstance(node, dict):
        if node.get("type") in (*STEP_TYPES, "consolidation", "conversation") and "id" in node:
            return True
        return any(_builtin_copy(v) for v in node.values() if isinstance(v, list | dict))
    return False


def upgrade_definition(data: dict[str, Any]) -> dict[str, Any]:
    """A workflow definition (as parsed YAML) with legacy names in their current form: the
    built-in workflow ids (in a copy of a built-in only), ``type: clarity`` steps,
    ``clarity-*`` skills, ``.clarity/`` files and the legacy CLI in ``allowed_tools``. Run
    folders keep the definition a run started with, so this is how an older run still loads,
    resumes and shows. Changes ``data``."""
    meta = data.get("workflow")
    if isinstance(meta, dict) and isinstance(meta.get("id"), str) and _builtin_copy(data):
        meta["id"] = workflow_id(meta["id"])
    for key in ("steps", "hooks"):
        if key in data:
            _walk(data[key])
    return data


# set on a conversation whose stored file was under ``.clarity/``: its next turn tells the
# engine session (started before the rename) where the file is now
LEGACY_FILE_FLAG = "legacy_file"
RENAMED_NOTE = (
    "Note from compose: the .clarity/ folder has been renamed to .consolidation/ (Clarity is"
    " now Fidelity Consolidation). The design summary you work on is now {file}; edit it"
    " there, never under .clarity/."
)


def _current(value: str, workdir: Path | None) -> str:
    """A repo-relative path saved under ``.clarity/`` in its current place, unless the old
    place is still there in ``workdir`` (the checkout isn't renamed yet: it stays valid)."""
    current = path(value)
    if current != value and workdir is not None and (workdir / value).exists():
        return value
    return current


def _current_absolute(value: str) -> str:
    """An absolute path to a file under a worktree's ``.clarity/``, as :func:`_current`."""
    marker = f"/{LEGACY_DIR}/"
    at = value.find(marker)
    if at < 0 or Path(value).exists():
        return value
    return value[: at + 1] + path(value[at + 1 :])


def _upgrade_paths(node: Any, workdir: Path | None) -> Any:
    if isinstance(node, str):
        return _current(node, workdir)
    if isinstance(node, list):
        return [_upgrade_paths(item, workdir) for item in node]
    if isinstance(node, dict):
        return {key: _upgrade_paths(value, workdir) for key, value in node.items()}
    return node


def _upgrade_conversations(conversations: dict[str, Any], workdir: Path | None) -> None:
    for conv in conversations.values():
        if not isinstance(conv, dict):
            continue
        file = conv.get("file")
        if isinstance(file, str):
            current = _current(file, workdir)
            if current != file:
                conv["file"] = current
                conv[LEGACY_FILE_FLAG] = True
        handoff = conv.get("handoff")
        guard = handoff.get("guard") if isinstance(handoff, dict) else None
        if isinstance(guard, dict) and isinstance(guard.get("path"), str):
            guard["path"] = _current_absolute(guard["path"])


def upgrade_state(data: dict[str, Any]) -> dict[str, Any]:
    """A run's saved ``state.json`` with paths under the legacy ``.clarity/`` in their
    current place: each conversation's ``file`` (flagged :data:`LEGACY_FILE_FLAG` when it
    changes) and its handoff guard's path, and the step outputs in ``completed`` (``{{
    steps.talk.output.file }}``). Only whole strings that are such a path change, and only
    when the old place is gone from the run's working directory (``workdir``): until its
    checkout is renamed (:func:`upgrade_run_state` then follows) they stay as they are.
    Changes ``data``."""
    workdir = Path(data["workdir"]) if isinstance(data.get("workdir"), str) else None
    _upgrade_conversations(data.get("conversations") or {}, workdir)
    for step in (data.get("completed") or {}).values():
        if isinstance(step, dict) and "result" in step:
            step["result"] = _upgrade_paths(step["result"], workdir)
    return data


def upgrade_run_state(state: Any, workdir: Path) -> None:
    """:func:`upgrade_state` on a loaded :class:`~compose.runner.state.RunState`, once its
    checkout ``workdir`` has been migrated (a run about to execute)."""
    _upgrade_conversations(state.conversations, workdir)
    for step in state.completed.values():
        step.result = _upgrade_paths(step.result, workdir)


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

WORKTREE = "consolidation"  # the worktree's folder name under worktrees/<repo>/
_migrated: set[str] = set()  # repos this process has finished migrating


def worktree_dir(worktrees: Path) -> Path:
    """The consolidation worktree under ``worktrees`` (``$COMPOSE_HOME/worktrees/<repo>``):
    ``consolidation``, or the legacy ``clarity`` folder while that one is still in use (it
    moves only when no foundation run needs it, see :func:`migrate_repo`)."""
    legacy = worktrees / LEGACY_BRANCH
    current = worktrees / WORKTREE
    if legacy.is_dir() and not current.exists():
        return legacy
    return current


def migrate_branch(repo_path: Path, worktrees: Path, branch: str) -> bool:
    """Rename the legacy ``clarity`` branch to ``branch`` (the default name, when it doesn't
    exist yet). Leaves it as it is, with a warning, when the person has it checked out in a
    checkout of their own, or when both branches exist. Returns whether nothing is left to
    do."""
    from compose.repos import git

    if branch != WORKTREE or not git.branch_exists(repo_path, LEGACY_BRANCH):
        return True
    if git.branch_exists(repo_path, branch):
        log.warning(
            "%s has both a %s and a %s branch; compose uses %s and leaves %s alone",
            repo_path, LEGACY_BRANCH, branch, branch, LEGACY_BRANCH,
        )  # fmt: skip
        return True
    ours = {(worktrees / LEGACY_BRANCH).resolve(), (worktrees / WORKTREE).resolve()}
    git.worktree_prune(repo_path)
    for wt in git.worktree_list(repo_path):
        if wt.branch == LEGACY_BRANCH and wt.path not in ours:
            log.warning(
                "%s has the %s branch checked out in %s; switch it to another branch so"
                " compose can rename it to %s",
                repo_path, LEGACY_BRANCH, wt.path, branch,
            )  # fmt: skip
            return False
    git.git(repo_path, "branch", "-m", LEGACY_BRANCH, branch)
    log.info("renamed branch %s to %s in %s", LEGACY_BRANCH, branch, repo_path)
    return True


def move_worktree(repo_path: Path, worktrees: Path) -> bool:
    """Move the legacy worktree folder ``worktrees/clarity`` to ``worktrees/consolidation``.
    Never clobbers. Returns whether nothing is left to do."""
    from compose.repos import git

    old, new = worktrees / LEGACY_BRANCH, worktrees / WORKTREE
    if not old.is_dir():
        return True
    if new.exists():
        log.warning("%s and %s both exist; compose uses %s", old, new, new)
        return True
    git.worktree_prune(repo_path)
    if any(wt.path == old.resolve() for wt in git.worktree_list(repo_path)):
        git.git(repo_path, "worktree", "move", str(old), str(new))
    else:
        os.rename(old, new)
    log.info("moved worktree %s to %s", old, new)
    return True


def _move(src: Path, dest: Path) -> bool:
    if not src.is_dir() or dest.exists():
        return False
    dest.parent.mkdir(parents=True, exist_ok=True)
    os.rename(src, dest)
    return True


def _renamed(relative: str) -> str:
    """A tracked path's place after :func:`migrate_checkout`."""
    relative = path(relative)
    legacy = f"{DIR}/{LEGACY_FAILURES}"
    if relative == legacy or relative.startswith(f"{legacy}/"):
        return f"{DIR}/{FAILURES}" + relative[len(legacy) :]
    return relative


def migrate_checkout(workdir: Path) -> bool:
    """Rename ``.clarity/`` to ``.consolidation/`` (and its ``failures/brainstorm/`` to
    ``failures/brainstorming/``) in the consolidation worktree ``workdir`` and commit the
    rename of the tracked files there, exactly as they were committed (changes not committed
    yet stay uncommitted). Nothing is overwritten: a ``.clarity/`` next to an existing
    ``.consolidation/`` is left alone. When the commit can't be made (staged changes of the
    person's, no git identity, a held ``index.lock``) the folders are moved back, so the
    worktree is as it was, and it is tried again later. Returns whether nothing is left to
    do."""
    from compose.repos import git

    legacy, current = workdir / LEGACY_DIR, workdir / DIR
    if legacy.is_dir() and current.exists():
        log.warning("%s has both %s and %s; left %s as it is", workdir, DIR, LEGACY_DIR, LEGACY_DIR)
        return True
    moves = ((legacy, current), (current / LEGACY_FAILURES, current / FAILURES))
    if not any(src.is_dir() and not dest.exists() for src, dest in moves):
        return True
    tracked = git.is_work_tree(workdir)
    if tracked and git.run_git(workdir, "diff", "--cached", "--quiet", check=False).returncode:
        log.warning("%s has staged changes; %s is renamed later", workdir, LEGACY_DIR)
        return False
    pathspec = (LEGACY_DIR, f"{DIR}/{LEGACY_FAILURES}")
    entries = []
    if tracked:
        listed = git.run_git(workdir, "ls-files", "-s", "-z", "--", *pathspec).stdout
        entries = [line for line in listed.split("\0") if line]
    done = [(src, dest) for src, dest in moves if _move(src, dest)]
    if not entries:
        log.info("renamed %s to %s in %s", LEGACY_DIR, DIR, workdir)
        return True
    info = []
    for line in entries:
        meta, _, name = line.partition("\t")
        mode, sha, _stage = meta.split()
        info.append(f"0 {'0' * len(sha)}\t{name}")
        info.append(f"{mode} {sha}\t{_renamed(name)}")
    try:
        git.run_git(workdir, "update-index", "-z", "--index-info", input_="\0".join(info) + "\0")
        git.git(
            workdir, "commit", "--quiet", "--no-verify", "-m",
            "Rename .clarity/ to .consolidation/ (Fidelity Consolidation)",
        )  # fmt: skip
    except git.GitError as exc:
        log.warning("could not commit the rename of %s in %s (%s); trying again later",
                    LEGACY_DIR, workdir, exc)  # fmt: skip
        git.run_git(workdir, "reset", "--quiet", "--", LEGACY_DIR, DIR, check=False)
        for src, dest in reversed(done):
            os.rename(dest, src)
        return False
    log.info("renamed %s to %s in %s", LEGACY_DIR, DIR, workdir)
    return True


def migrated(repo_path: Path) -> bool:
    """Whether this process has finished :func:`migrate_repo` for ``repo_path``."""
    return str(repo_path.resolve()) in _migrated


def migrate_repo(repo_path: Path, worktrees: Path, branch: str, *, in_use: bool) -> bool:
    """Rename what compose made under the legacy names in one repo: the ``clarity`` branch
    (:func:`migrate_branch`), ``.clarity/`` in its worktree (:func:`migrate_checkout`) and,
    unless a foundation run is ``in_use`` (its paused conversation was started in the old
    folder, and an engine keys its sessions by folder), the worktree folder itself
    (:func:`move_worktree`). The caller holds the repo lock, so no run is working there.

    Returns whether nothing is left to do; that is remembered for the process, so later
    calls cost nothing. Logs and goes on on failure (compose reads the legacy names as they
    are), and the next call tries again."""
    key = str(repo_path.resolve())
    if key in _migrated:
        return True
    try:
        complete = migrate_branch(repo_path, worktrees, branch)
        workdir = worktree_dir(worktrees)
        if workdir.is_dir():
            complete = migrate_checkout(workdir) and complete
        if in_use:
            held = (worktrees / LEGACY_BRANCH).is_dir() and not (worktrees / WORKTREE).exists()
            if held:
                log.info(
                    "kept the worktree %s where it is while a paused or failed foundation run"
                    " needs it; it moves to %s once that run has ended",
                    worktrees / LEGACY_BRANCH, worktrees / WORKTREE,
                )  # fmt: skip
            complete = complete and not held
        else:
            complete = move_worktree(repo_path, worktrees) and complete
    except Exception:
        log.exception("could not migrate %s from Clarity to Fidelity Consolidation", repo_path)
        return False
    if complete:
        _migrated.add(key)
    return complete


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
