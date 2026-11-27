-- Access: people who sign in, their role per repo, server/repo settings, and the audit trail.

CREATE TABLE users (
    id          TEXT PRIMARY KEY,           -- "<issuer>|<sub>"
    sub         TEXT NOT NULL,
    issuer      TEXT NOT NULL,
    email       TEXT,
    name        TEXT NOT NULL,
    created_at  TEXT NOT NULL,
    last_seen   TEXT
);

CREATE TABLE repo_members (
    id        TEXT PRIMARY KEY,
    repo_id   TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    user_id   TEXT REFERENCES users(id) ON DELETE CASCADE,
    email     TEXT,                         -- pending: the person has not signed in yet
    role      TEXT NOT NULL CHECK (role IN ('member','tech_lead','superuser')),
    added_by  TEXT NOT NULL,
    added_at  TEXT NOT NULL,
    CHECK (user_id IS NOT NULL OR email IS NOT NULL),
    UNIQUE (repo_id, user_id),
    UNIQUE (repo_id, email)
);

CREATE TABLE audit (
    id           TEXT PRIMARY KEY,
    ts           TEXT NOT NULL,
    actor_id     TEXT NOT NULL,
    actor_name   TEXT NOT NULL,
    action       TEXT NOT NULL,
    repo_id      TEXT,
    work_item_id TEXT,
    run_id       TEXT,
    detail_json  TEXT NOT NULL DEFAULT '{}',
    result       TEXT NOT NULL CHECK (result IN ('ok','denied'))
);
CREATE INDEX audit_ts ON audit (ts);
CREATE INDEX audit_repo_ts ON audit (repo_id, ts);
CREATE INDEX audit_actor_ts ON audit (actor_id, ts);

CREATE TABLE repo_settings (
    repo_id         TEXT PRIMARY KEY REFERENCES repos(id) ON DELETE CASCADE,
    test_command    TEXT,
    allowed_tools   TEXT NOT NULL DEFAULT '',
    default_engine  TEXT NOT NULL DEFAULT 'auto'
);

CREATE TABLE server_settings (
    key    TEXT PRIMARY KEY,
    value  TEXT NOT NULL                    -- JSON
);
