-- Existing unstarted items were created through the queue; preserve that membership.
ALTER TABLE work_items ADD COLUMN queued INTEGER NOT NULL DEFAULT 1 CHECK (queued IN (0, 1));
