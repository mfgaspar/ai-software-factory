CREATE TABLE grill_sessions (
    id TEXT PRIMARY KEY,
    repo_id TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('active', 'archived')),
    version INTEGER NOT NULL DEFAULT 0,
    intention TEXT NOT NULL,
    preset TEXT NOT NULL,
    engine TEXT NOT NULL,
    model TEXT,
    engine_session_id TEXT,
    branch TEXT NOT NULL,
    worktree_path TEXT NOT NULL,
    created_by TEXT,
    created_at TEXT NOT NULL,
    archived_at TEXT
);

CREATE UNIQUE INDEX grill_sessions_one_active_per_repo
    ON grill_sessions(repo_id) WHERE status = 'active';

CREATE TABLE grill_turns (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES grill_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN
        ('queued', 'running', 'completed', 'failed', 'stopped', 'needs_reconciliation')),
    payload_json TEXT NOT NULL,
    result_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (session_id, seq),
    UNIQUE (session_id, key)
);

CREATE UNIQUE INDEX grill_turns_one_running
    ON grill_turns(session_id) WHERE status = 'running';

CREATE TABLE grill_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES grill_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('message', 'activity', 'status', 'error', 'usage')),
    payload_json TEXT NOT NULL,
    by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (session_id, seq)
);
