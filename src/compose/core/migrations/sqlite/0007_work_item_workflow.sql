-- The workflow a work item runs, chosen when it is created (default per type: automated for
-- a feature, bugfix for a bug). Earlier items get their type's default.
ALTER TABLE work_items ADD COLUMN workflow TEXT NOT NULL DEFAULT '';
UPDATE work_items SET workflow = CASE type WHEN 'bug' THEN 'bugfix' ELSE 'automated' END;
