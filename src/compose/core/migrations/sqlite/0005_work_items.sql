-- Work items: a feature or bug to build, queued by a person or a backlog sync. Their status
-- is derived from the item and its latest run (compose.workitems.status), never stored.
CREATE TABLE work_items (
    id            TEXT PRIMARY KEY,         -- "CB-<n>"
    number        INTEGER NOT NULL UNIQUE,  -- one sequence per server (server_settings)
    repo_id       TEXT NOT NULL REFERENCES repos(id) ON DELETE CASCADE,
    type          TEXT NOT NULL CHECK (type IN ('feature','bug')),
    title         TEXT NOT NULL,
    spec          TEXT NOT NULL,
    priority      TEXT NOT NULL DEFAULT 'P2' CHECK (priority IN ('P0','P1','P2')),
    start_mode    TEXT NOT NULL DEFAULT 'manual' CHECK (start_mode IN ('manual','auto')),
    engine        TEXT NOT NULL DEFAULT 'auto' CHECK (engine IN ('auto','claude','copilot')),
    inputs_json   TEXT NOT NULL DEFAULT '{}',
    source        TEXT NOT NULL DEFAULT 'manual'
                  CHECK (source IN ('manual','jira','azure_devops','github')),
    source_key    TEXT,
    created_by    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    feature_id    TEXT REFERENCES features(id) ON DELETE SET NULL,
    run_ids_json  TEXT NOT NULL DEFAULT '[]', -- oldest first; the last is the latest run
    start_error   TEXT,                     -- why an automatic start was refused
    abort_reason  TEXT,
    aborted_by    TEXT
);
CREATE INDEX work_items_repo ON work_items (repo_id, number);
