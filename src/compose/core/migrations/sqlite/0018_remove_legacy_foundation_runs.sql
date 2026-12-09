CREATE TABLE foundation_run_artifact_cleanup (
    run_id TEXT PRIMARY KEY
);

CREATE TABLE legacy_foundation_session_cleanup (
    session_id TEXT PRIMARY KEY
);

WITH RECURSIVE legacy_runs(id) AS (
    SELECT id
    FROM runs
    WHERE feature_id IS NULL
      AND parent_run_id IS NULL
      AND workflow_id IN ('brainstorming', 'brainstorming-check', 'fidelity', 'fidelity-validate')
    UNION
    SELECT child.id
    FROM runs AS child
    JOIN legacy_runs AS parent ON child.parent_run_id = parent.id
)
INSERT INTO foundation_run_artifact_cleanup (run_id)
SELECT id FROM legacy_runs;

INSERT INTO legacy_foundation_session_cleanup (session_id)
SELECT DISTINCT s.id
FROM foundation_sessions AS s
JOIN session_items AS i ON i.session_id = s.id
WHERE s.status = 'archived'
  AND i.run_id IN (SELECT run_id FROM foundation_run_artifact_cleanup);

DELETE FROM session_items
WHERE run_id IN (SELECT run_id FROM foundation_run_artifact_cleanup);

DELETE FROM runs
WHERE feature_id IS NULL
  AND parent_run_id IS NULL
  AND workflow_id IN ('brainstorming', 'brainstorming-check', 'fidelity', 'fidelity-validate');

DELETE FROM foundation_sessions
WHERE id IN (SELECT session_id FROM legacy_foundation_session_cleanup)
  AND status = 'archived'
  AND NOT EXISTS (
      SELECT 1 FROM session_items WHERE session_items.session_id = foundation_sessions.id
  )
  AND NOT EXISTS (
      SELECT 1 FROM foundation_turns WHERE foundation_turns.session_id = foundation_sessions.id
  );

DROP TABLE legacy_foundation_session_cleanup;
