"""The shipped consolidation manifest and a project's ``.consolidation/config.yml``, as plain
mappings."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import yaml

from compose.engines.claude.install import ASSETS

MANIFEST_FILE = ASSETS / "templates" / "consolidation" / "manifest.yml"
CONFIG_NAME = "config.yml"


def load_yaml(path: Path, what: str, error: type[Exception]) -> dict[str, Any]:
    """The mapping in ``path``; raises ``error`` naming ``what`` when it isn't one."""
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise error(f"{what} is not valid YAML: {exc}") from exc
    if data is None:
        return {}
    if not isinstance(data, dict):
        raise error(f"{what} must be a YAML mapping")
    return data


def load(consolidation: Path, error: type[Exception]) -> tuple[dict[str, Any], dict[str, Any]]:
    """The shipped manifest and the project's config (empty when there is none)."""
    manifest = load_yaml(MANIFEST_FILE, "the consolidation manifest", error)
    config_file = consolidation / CONFIG_NAME
    name = f"{consolidation.name}/{CONFIG_NAME}"
    config = load_yaml(config_file, name, error) if config_file.is_file() else {}
    return manifest, config
