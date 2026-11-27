from __future__ import annotations

from pathlib import Path

import pytest

from compose.access import audit, members, settings
from compose.access.models import RepoSettings, Role
from compose.core.db import Database
from compose.core.home import Home
from compose.repos import registry


def _repo(db: Database, home: Home, path: Path, name: str) -> str:
    return registry.add_repo(db, home, str(path), name=name).id


def test_upsert_user_creates_then_updates_last_seen(db: Database) -> None:
    first = members.upsert_user(db, issuer="https://dex", sub="u1", email="a@x.io", name="Ann")
    assert first.id == "https://dex|u1"
    again = members.upsert_user(db, issuer="https://dex", sub="u1", email="a@x.io", name="Ann B")
    assert again.name == "Ann B"
    assert again.created_at == first.created_at
    assert again.last_seen is not None and first.last_seen is not None
    assert again.last_seen >= first.last_seen
    assert len(members.list_users(db)) == 1


def test_pending_member_binds_on_first_sign_in(db: Database, home: Home, git_repo: Path) -> None:
    repo = _repo(db, home, git_repo, "app")
    pending = members.set_role(db, repo, email="Ann@X.io", role=Role.TECH_LEAD, added_by="boss")
    assert pending.user_id is None
    assert members.list_members(db, repo)[0]["pending"] is True
    user = members.upsert_user(db, issuer="https://dex", sub="u1", email="ann@x.io", name="Ann")
    assert members.role_of(db, user.id, repo) == Role.TECH_LEAD
    assert members.roles_of(db, user.id) == {repo: Role.TECH_LEAD}
    assert members.list_members(db, repo)[0]["pending"] is False


def test_remove_last_superuser_refused(db: Database, home: Home, git_repo: Path) -> None:
    repo = _repo(db, home, git_repo, "app")
    user = members.upsert_user(db, issuer="i", sub="s", email=None, name="Ann")
    members.set_role(db, repo, user_id=user.id, role=Role.SUPERUSER, added_by="x")
    with pytest.raises(members.LastSuperuser):
        members.remove(db, repo, user.id)
    assert members.role_of(db, user.id, repo) == Role.SUPERUSER
    members.remove(db, repo, user.id, allow_last=True)
    assert members.role_of(db, user.id, repo) is None


def test_pending_superuser_does_not_count_for_the_guard(
    db: Database, home: Home, git_repo: Path
) -> None:
    repo = _repo(db, home, git_repo, "app")
    user = members.upsert_user(db, issuer="i", sub="s", email=None, name="Ann")
    members.set_role(db, repo, user_id=user.id, role=Role.SUPERUSER, added_by="x")
    members.set_role(db, repo, email="p@x.io", role=Role.SUPERUSER, added_by="x")
    with pytest.raises(members.LastSuperuser):
        members.remove(db, repo, user.id)
    members.remove(db, repo, "p@x.io")  # a pending Superuser can always be removed
    assert [m["user_id"] for m in members.list_members(db, repo)] == [user.id]


def test_repo_member_has_its_own_primary_key(db: Database, home: Home, git_repo: Path) -> None:
    from compose.access.models import RepoMember
    from compose.core import store

    repo = _repo(db, home, git_repo, "app")
    a = members.set_role(db, repo, email="a@x.io", role=Role.MEMBER, added_by="x")
    b = members.set_role(db, repo, email="b@x.io", role=Role.MEMBER, added_by="x")
    assert a.id != b.id
    a.role = Role.TECH_LEAD
    store.update(db, a)
    assert store.get(db, RepoMember, b.id).role == Role.MEMBER  # type: ignore[union-attr]
    assert store.get(db, RepoMember, a.id).role == Role.TECH_LEAD  # type: ignore[union-attr]


def test_audit_query_filters_and_pages(db: Database) -> None:
    for repo, action in (("a", "one"), ("b", "two"), ("a", "three")):
        audit.record(db, actor_id="u", actor_name="U", action=action, repo_id=repo)
    got = audit.query(db, repo_ids={"a"})
    assert [e.action for e in got] == ["three", "one"]
    assert [e.action for e in audit.query(db, repo_ids=None)] == ["three", "two", "one"]
    rest = audit.query(db, repo_ids=None, before=got[0].id)
    assert [e.action for e in rest] == ["two", "one"]
    assert audit.query(db, repo_ids=set()) == []
    assert [e.action for e in audit.query(db, repo_ids=None, action="two")] == ["two"]
    assert len(audit.query(db, repo_ids=None, limit=1)) == 1


def test_audit_csv_header_and_row(db: Database) -> None:
    entry = audit.record(
        db, actor_id="u1", actor_name="Ann", action="run.start", repo_id="r",
        detail={"k": "v"}, result="denied",
    )  # fmt: skip
    lines = audit.to_csv([entry]).splitlines()
    assert lines[0] == (
        "id,ts,actor_id,actor_name,action,repo_id,work_item_id,run_id,result,detail"
    )
    assert lines[1].endswith(',"{""k"": ""v""}"')
    assert lines[1].split(",")[2:5] == ["u1", "Ann", "run.start"]
    assert lines[1].split(",")[0] == entry.id
    assert "denied" in lines[1]


def test_item_numbers_increase_from_1(db: Database) -> None:
    assert [settings.next_item_number(db) for _ in range(3)] == [1, 2, 3]


def test_capacity_default_3_and_bounds(db: Database) -> None:
    assert settings.get_capacity(db) == 3
    settings.set_capacity(db, 50)
    assert settings.get_capacity(db) == 50
    for bad in (0, 51):
        with pytest.raises(ValueError):
            settings.set_capacity(db, bad)


def test_repo_settings_default_and_save(db: Database, home: Home, git_repo: Path) -> None:
    repo = _repo(db, home, git_repo, "app")
    assert settings.repo_settings(db, repo).default_engine == "auto"
    settings.save_repo_settings(db, RepoSettings(repo_id=repo, test_command="pytest"))
    settings.save_repo_settings(db, RepoSettings(repo_id=repo, test_command="make test"))
    assert settings.repo_settings(db, repo).test_command == "make test"
