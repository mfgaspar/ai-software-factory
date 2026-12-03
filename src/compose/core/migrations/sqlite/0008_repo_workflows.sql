-- The workflow each project's new work items run by default, per type (a work item can still
-- choose another): automated for a feature, bugfix for a bug unless a Superuser changes it.
ALTER TABLE repo_settings ADD COLUMN feature_workflow TEXT NOT NULL DEFAULT 'automated';
ALTER TABLE repo_settings ADD COLUMN bug_workflow TEXT NOT NULL DEFAULT 'bugfix';
