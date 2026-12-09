CREATE TABLE grill_attachments (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES grill_sessions(id) ON DELETE CASCADE,
    relative_path TEXT NOT NULL,
    worktree_path TEXT NOT NULL,
    size INTEGER NOT NULL,
    content_type TEXT,
    created_by TEXT,
    created_at TEXT NOT NULL
);

CREATE INDEX grill_attachments_by_session
    ON grill_attachments(session_id, created_at, id);
