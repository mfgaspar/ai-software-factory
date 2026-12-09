ALTER TABLE grill_sessions
ADD COLUMN coverage_mode TEXT NOT NULL DEFAULT 'optional'
CHECK (coverage_mode IN ('optional', 'mandatory'));
