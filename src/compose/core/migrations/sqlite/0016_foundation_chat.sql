ALTER TABLE foundation_sessions ADD COLUMN engine TEXT;
ALTER TABLE foundation_sessions ADD COLUMN engine_session_id TEXT;
ALTER TABLE foundation_sessions ADD COLUMN approved_json TEXT;

CREATE TABLE foundation_turns (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES foundation_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    key TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN
        ('queued', 'running', 'completed', 'failed', 'needs_reconciliation')),
    payload_json TEXT NOT NULL,
    result_json TEXT,
    engine_session_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (session_id, seq),
    UNIQUE (session_id, key)
);

CREATE UNIQUE INDEX foundation_turns_one_running
    ON foundation_turns(session_id) WHERE status = 'running';
