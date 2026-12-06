-- One continuous conversation thread per repo; items are append-only, ordered by seq.
CREATE TABLE foundation_sessions (
    id            TEXT PRIMARY KEY,
    repo_id       TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    status        TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    version       INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    created_by    TEXT,
    archived_at   TEXT,
    restored_from TEXT REFERENCES foundation_sessions(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX foundation_sessions_one_active
    ON foundation_sessions(repo_id) WHERE status = 'active';

CREATE TABLE session_items (
    id          TEXT PRIMARY KEY,
    session_id  TEXT NOT NULL REFERENCES foundation_sessions(id) ON DELETE CASCADE,
    seq         INTEGER NOT NULL,
    chapter     INTEGER NOT NULL DEFAULT 0,
    kind        TEXT NOT NULL CHECK (kind IN (
        'chapter_started', 'message', 'reply', 'activity',
        'question', 'handoff', 'run_status', 'closing')),
    at          TEXT NOT NULL,
    by          TEXT,
    run_id      TEXT,
    key         TEXT,
    payload_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE (session_id, seq),
    UNIQUE (session_id, key)
);
