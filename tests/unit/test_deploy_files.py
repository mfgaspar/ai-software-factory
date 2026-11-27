"""The container image and the Docker Compose deployment files."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

from compose.core.config import Config

ROOT = Path(__file__).resolve().parents[2]
DEPLOY = ROOT / "deploy" / "docker-compose"


def _yaml(name: str) -> dict[str, Any]:
    data = yaml.safe_load((DEPLOY / name).read_text())
    assert isinstance(data, dict)
    return data


def test_compose_file_parses_and_names_services() -> None:
    services = _yaml("docker-compose.yml")["services"]
    assert set(services) == {"compose", "dex"}


def test_dex_config_has_both_clients() -> None:
    clients = {c["id"]: c for c in _yaml("dex.yml")["staticClients"]}
    assert set(clients) == {"compose-desktop", "compose-web"}
    assert clients["compose-desktop"]["public"] is True
    assert "http://localhost:5173/callback" in clients["compose-web"]["redirectURIs"]


def test_compose_config_loads() -> None:
    config = Config.model_validate(_yaml("compose-config.yml"))
    assert config.auth.issuer == _yaml("dex.yml")["issuer"]
    assert set(config.auth.client_ids) == {"compose-desktop", "compose-web"}
    assert config.auth.admin_groups == ["compose-admins"]
    assert config.server.cors_origins


def test_dockerfile_runs_as_non_root() -> None:
    text = (ROOT / "Dockerfile").read_text()
    assert re.search(r"^USER compose$", text, re.MULTILINE)
    assert "10001" in text


def test_env_example_has_no_real_secrets() -> None:
    values = []
    for line in (DEPLOY / ".env.example").read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            name, _, value = line.partition("=")
            values.append((name, value))
    assert values
    assert all(value in ("", "change-me") for _, value in values)
    # any non-empty token would be a publicly known Admin bearer token
    assert dict(values)["COMPOSE_API_TOKEN"] == ""


def test_compose_service_requires_token_and_configures_git_credentials() -> None:
    env = _yaml("docker-compose.yml")["services"]["compose"]["environment"]
    assert env["COMPOSE_API_TOKEN"].startswith("${COMPOSE_API_TOKEN:?")
    assert env["GIT_CONFIG_COUNT"] == "1"
    assert env["GIT_CONFIG_KEY_0"] == "credential.https://github.com.helper"
    helper = env["GIT_CONFIG_VALUE_0"]
    assert "x-access-token" in helper and "$$GH_TOKEN" in helper
    assert "${" not in helper  # the token is read at run time, never interpolated into config


def test_dockerfile_uses_node_22() -> None:
    assert "setup_22.x" in (ROOT / "Dockerfile").read_text()
