from __future__ import annotations

import base64
import json
from typing import Any

import pytest

from compose.access.oidc import OidcError, TokenVerifier
from tests.unit.oidc_helpers import FakeIssuer


def _verifier(issuer: FakeIssuer, **kw: Any) -> TokenVerifier:
    return TokenVerifier(issuer.issuer, ["compose-desktop"], jwks=issuer.jwks, **kw)


def test_valid_token_gives_claims() -> None:
    fake = FakeIssuer()
    claims = _verifier(fake).verify(fake.token("alice", groups=["eng", "ops"]))
    assert claims.issuer == "https://dex.test"
    assert claims.sub == "alice"
    assert claims.email == "alice@example.com"
    assert claims.name == "Alice"
    assert claims.groups == ("eng", "ops")


def test_email_verified_only_when_the_token_says_so() -> None:
    fake = FakeIssuer()
    v = _verifier(fake)
    assert v.verify(fake.token()).email_verified is True
    assert v.verify(fake.token(email_verified=False)).email_verified is False
    assert v.verify(fake.token(email_verified=None)).email_verified is False  # absent


def test_name_falls_back_to_email_then_sub() -> None:
    fake = FakeIssuer()
    v = _verifier(fake)
    assert v.verify(fake.token(name=None)).name == "alice@example.com"
    assert v.verify(fake.token(name=None, email=None)).name == "alice"


def test_expired_token_refused() -> None:
    fake = FakeIssuer()
    with pytest.raises(OidcError):
        _verifier(fake).verify(fake.token(exp_in=-3600))


def test_wrong_audience_refused() -> None:
    fake = FakeIssuer()
    with pytest.raises(OidcError):
        _verifier(fake).verify(fake.token(aud="someone-else"))


def test_wrong_issuer_refused() -> None:
    fake = FakeIssuer()
    with pytest.raises(OidcError):
        _verifier(fake).verify(fake.token(issuer="https://evil.test"))


def test_bad_signature_refused() -> None:
    fake, other = FakeIssuer(), FakeIssuer()
    with pytest.raises(OidcError):
        _verifier(fake).verify(other.token())


def test_unknown_kid_refetches_once() -> None:
    fake = FakeIssuer()
    calls: list[int] = []

    def jwks() -> dict[str, Any]:
        calls.append(1)
        return fake.jwks()

    v = TokenVerifier(fake.issuer, ["compose-desktop"], jwks=jwks)
    with pytest.raises(OidcError):
        v.verify(fake.token(kid="rotated"))
    assert len(calls) == 2


def test_groups_claim_name_configurable() -> None:
    fake = FakeIssuer()
    token = fake.token(groups=["admins"], groups_claim="roles")
    claims = _verifier(fake, groups_claim="roles").verify(token)
    assert claims.groups == ("admins",)
    assert _verifier(fake).verify(token).groups == ()


def test_none_algorithm_refused() -> None:
    fake = FakeIssuer()

    def b64(obj: dict[str, Any]) -> str:
        return base64.urlsafe_b64encode(json.dumps(obj).encode()).rstrip(b"=").decode()

    token = (
        b64({"alg": "none", "typ": "JWT", "kid": fake.kid})
        + "."
        + b64(
            {
                "iss": fake.issuer,
                "sub": "alice",
                "aud": "compose-desktop",
                "iat": 1,
                "exp": 9999999999,
            }
        )
        + "."
    )
    with pytest.raises(OidcError):
        _verifier(fake).verify(token)


def test_garbage_token_refused() -> None:
    with pytest.raises(OidcError):
        _verifier(FakeIssuer()).verify("not-a-jwt")
