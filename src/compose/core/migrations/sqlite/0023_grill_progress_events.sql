CREATE TABLE grill_events_new (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES grill_sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN
        ('message', 'progress', 'activity', 'status', 'error', 'usage')),
    payload_json TEXT NOT NULL,
    by TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (session_id, seq)
);

INSERT INTO grill_events_new (id, session_id, seq, kind, payload_json, by, created_at)
SELECT id, session_id, seq, kind, payload_json, by, created_at
FROM grill_events;

DROP TABLE grill_events;
ALTER TABLE grill_events_new RENAME TO grill_events;
