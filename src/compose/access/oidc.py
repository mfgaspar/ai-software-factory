"""Verify the OpenID Connect ID tokens that Dex issues."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx
import jwt

_ALGORITHMS = ["RS256", "ES256"]
_JWKS_TTL_SECONDS = 600


class OidcError(Exception):
    """A token was refused; the message says why."""


@dataclass(frozen=True)
class Claims:
    issuer: str
    sub: str
    email: str | None
    name: str
    groups: tuple[str, ...]
    email_verified: bool = False  # the provider vouches for the email (absent: it doesn't)


class TokenVerifier:
    def __init__(
        self,
        issuer: str,
        client_ids: list[str],
        *,
        groups_claim: str = "groups",
        jwks: Callable[[], dict[str, Any]] | None = None,
        leeway_seconds: int = 30,
    ) -> None:
        self._issuer = issuer
        self._client_ids = list(client_ids)
        self._groups_claim = groups_claim
        self._leeway = leeway_seconds
        self._source = jwks or self._fetch_jwks
        self._keys: list[dict[str, Any]] | None = None
        self._fetched_at = 0.0

    def verify(self, token: str) -> Claims:
        try:
            header = jwt.get_unverified_header(token)
            key = self._signing_key(header.get("kid"))
            payload = jwt.decode(
                token,
                key,
                algorithms=_ALGORITHMS,
                audience=self._client_ids,
                issuer=self._issuer,
                leeway=self._leeway,
                options={"require": ["exp", "iat", "sub"]},
            )
        except OidcError:
            raise
        except (jwt.PyJWTError, ValueError, TypeError) as exc:
            raise OidcError(f"token refused: {exc}") from exc
        email = payload.get("email") or None
        sub = str(payload["sub"])
        raw_groups = payload.get(self._groups_claim) or []
        if isinstance(raw_groups, str):
            raw_groups = [raw_groups]
        return Claims(
            issuer=self._issuer,
            sub=sub,
            email=email,
            name=payload.get("name") or email or sub,
            groups=tuple(str(g) for g in raw_groups),
            email_verified=payload.get("email_verified") in (True, "true"),
        )

    def _signing_key(self, kid: str | None) -> Any:
        keys = self._cached_keys()
        found = self._select(keys, kid)
        if found is None:
            found = self._select(self._refresh(), kid)
        if found is None:
            raise OidcError(f"no signing key matches kid {kid!r}")
        return jwt.PyJWK(found).key

    @staticmethod
    def _select(keys: list[dict[str, Any]], kid: str | None) -> dict[str, Any] | None:
        if kid is None:
            return keys[0] if len(keys) == 1 else None
        return next((k for k in keys if k.get("kid") == kid), None)

    def _cached_keys(self) -> list[dict[str, Any]]:
        if self._keys is None or time.monotonic() - self._fetched_at > _JWKS_TTL_SECONDS:
            return self._refresh()
        return self._keys

    def _refresh(self) -> list[dict[str, Any]]:
        try:
            doc = self._source()
        except OidcError:
            raise
        except Exception as exc:  # a failed fetch refuses the token, never crashes the caller
            raise OidcError(f"could not load the signing keys: {exc}") from exc
        keys = doc.get("keys") if isinstance(doc, dict) else None
        if not isinstance(keys, list):
            raise OidcError("the signing keys document is malformed")
        self._keys = keys
        self._fetched_at = time.monotonic()
        return keys

    def _fetch_jwks(self) -> dict[str, Any]:
        base = self._issuer.rstrip("/")
        discovery = httpx.get(f"{base}/.well-known/openid-configuration", timeout=10)
        discovery.raise_for_status()
        response = httpx.get(discovery.json()["jwks_uri"], timeout=10)
        response.raise_for_status()
        return response.json()  # type: ignore[no-any-return]
