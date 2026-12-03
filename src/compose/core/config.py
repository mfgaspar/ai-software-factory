"""User configuration, loaded from ``$COMPOSE_HOME/config.yml``."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from compose.core.home import Home

TOKEN_ENV = "COMPOSE_API_TOKEN"
SAMPLE_DATA_ENV = "COMPOSE_SAMPLE_DATA"
_TRUE = frozenset({"1", "true", "yes", "on"})


class ConfigError(Exception):
    """The config file exists but cannot be used."""


class _Section(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ServerConfig(_Section):
    name: str = "compose"  # what clients call this server (GET /server)
    host: str = "127.0.0.1"
    port: int = Field(default=8765, ge=1, le=65535)
    token: str | None = None
    cors_origins: list[str] = Field(default_factory=list)  # browser origins allowed to call
    # starting capacity (work item runs created or running at once); an Admin's
    # PUT /server/settings takes precedence once made
    capacity: int | None = Field(default=None, ge=1, le=50)
    # made-up backlogs and quality scores standing in for integrations that don't exist yet
    # (compose serve --sample-data); off, the backlog is empty and import is refused
    sample_data: bool = False


class AuthConfig(_Section):
    # sign-in through an OpenID Connect issuer (Dex); without an issuer the server is open
    # (or guarded by server.token alone), as before
    issuer: str | None = None
    client_ids: list[str] = Field(default_factory=list)  # accepted token audiences
    public_client_id: str = "compose-desktop"  # the client id GET /server tells clients
    admin_groups: list[str] = Field(default_factory=list)  # token groups that make an Admin
    groups_claim: str = "groups"


class DefaultsConfig(_Section):
    engine: str = "claude"
    model: str | None = None
    workflow: str = "automated"  # what compose run starts when no workflow is named


class ClarityConfig(_Section):
    branch: str = Field(default="clarity", min_length=1)  # where clarity runs work


class FeaturesConfig(_Section):
    # a completed feature run fast-forwards the default branch to the feature branch
    merge: bool = True


class NotificationsConfig(_Section):
    enabled: bool = True  # desktop notifications when a run waits for a person or ends


class TelemetryConfig(_Section):
    # export runs as OpenTelemetry traces and metrics (needs compose-sdd[otel]); where they go
    # is set by the standard OTEL_EXPORTER_OTLP_* environment variables
    enabled: bool = False
    service_name: str = "compose"


class Config(_Section):
    server: ServerConfig = Field(default_factory=ServerConfig)
    auth: AuthConfig = Field(default_factory=AuthConfig)
    defaults: DefaultsConfig = Field(default_factory=DefaultsConfig)
    clarity: ClarityConfig = Field(default_factory=ClarityConfig)
    features: FeaturesConfig = Field(default_factory=FeaturesConfig)
    notifications: NotificationsConfig = Field(default_factory=NotificationsConfig)
    telemetry: TelemetryConfig = Field(default_factory=TelemetryConfig)
    # default engine_options per engine, under the workflow's and step's own
    engines: dict[str, dict[str, Any]] = Field(default_factory=dict)


def _format_validation_error(path: Path, err: ValidationError) -> str:
    lines = [f"Invalid compose config in {path}:"]
    for item in err.errors():
        where = ".".join(str(p) for p in item["loc"]) or "(root)"
        lines.append(f"  {where}: {item['msg']}")
    return "\n".join(lines)


def load_config(home: Home) -> Config:
    """Load the config file; a missing file means all defaults.

    ``COMPOSE_API_TOKEN`` overrides ``server.token``; ``COMPOSE_SAMPLE_DATA``, when set,
    ``server.sample_data`` (``1``, ``true``, ``yes`` or ``on`` turn it on).
    """
    path = home.config_path
    data: object = {}
    if path.exists():
        try:
            data = yaml.safe_load(path.read_text()) or {}
        except yaml.YAMLError as exc:
            raise ConfigError(f"Cannot parse compose config {path}: {exc}") from exc
        if not isinstance(data, dict):
            raise ConfigError(f"Invalid compose config in {path}: top level must be a mapping")
    try:
        config = Config.model_validate(data)
    except ValidationError as exc:
        raise ConfigError(_format_validation_error(path, exc)) from exc
    token = os.environ.get(TOKEN_ENV)
    if token:
        config.server.token = token
    sample = os.environ.get(SAMPLE_DATA_ENV)
    if sample is not None:
        config.server.sample_data = sample.strip().lower() in _TRUE
    return config
