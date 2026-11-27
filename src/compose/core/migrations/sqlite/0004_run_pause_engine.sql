-- A person's pause (asked for while the run is running; it stops before its next step) and
-- the engine a run was started on (NULL: the workflow's, else the configured default).
ALTER TABLE runs ADD COLUMN pause_requested INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN engine TEXT;
