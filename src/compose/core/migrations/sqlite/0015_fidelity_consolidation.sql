-- Clarity is now Fidelity Consolidation (clarity -> consolidation) and Brainstorm is now
-- Brainstorming (brainstorm -> brainstorming): rewrite the names stored in rows. Tables and
-- columns keep their names (none carries the old words). Safe to run on rows already renamed.

UPDATE runs SET workflow_id = CASE workflow_id
    WHEN 'clarity' THEN 'consolidation'
    WHEN 'clarity-validate' THEN 'consolidation-validate'
    WHEN 'brainstorm' THEN 'brainstorming'
    WHEN 'brainstorm-check' THEN 'brainstorming-check'
    END
WHERE workflow_id IN ('clarity', 'clarity-validate', 'brainstorm', 'brainstorm-check');

UPDATE step_execs SET step_type = 'consolidation' WHERE step_type = 'clarity';

UPDATE work_items SET workflow = CASE workflow
    WHEN 'clarity' THEN 'consolidation'
    WHEN 'clarity-validate' THEN 'consolidation-validate'
    WHEN 'brainstorm' THEN 'brainstorming'
    WHEN 'brainstorm-check' THEN 'brainstorming-check'
    END
WHERE workflow IN ('clarity', 'clarity-validate', 'brainstorm', 'brainstorm-check');

UPDATE audit SET action = CASE action
    WHEN 'start_clarity' THEN 'start_consolidation'
    WHEN 'start_clarity_refused' THEN 'start_consolidation_refused'
    WHEN 'clarity_answers' THEN 'consolidation_answers'
    WHEN 'clarity_validate' THEN 'consolidation_validate'
    WHEN 'clarity_merge' THEN 'consolidation_merge'
    WHEN 'start_brainstorm' THEN 'start_brainstorming'
    WHEN 'reset_brainstorm' THEN 'reset_brainstorming'
    WHEN 'restore_brainstorm' THEN 'restore_brainstorming'
    WHEN 'brainstorm_message' THEN 'brainstorming_message'
    END
WHERE action IN (
    'start_clarity', 'start_clarity_refused', 'clarity_answers', 'clarity_validate',
    'clarity_merge', 'start_brainstorm', 'reset_brainstorm', 'restore_brainstorm',
    'brainstorm_message');

UPDATE audit SET detail_json = json_set(detail_json, '$.workflow', CASE json_extract(detail_json, '$.workflow')
    WHEN 'clarity' THEN 'consolidation'
    WHEN 'clarity-validate' THEN 'consolidation-validate'
    WHEN 'brainstorm' THEN 'brainstorming'
    WHEN 'brainstorm-check' THEN 'brainstorming-check'
    END)
WHERE json_valid(detail_json)
    AND json_extract(detail_json, '$.workflow') IN ('clarity', 'clarity-validate', 'brainstorm', 'brainstorm-check');

-- start_brainstorm rows kept the (ignored) then_clarity and clarity_mode the request gave
UPDATE audit SET detail_json = json_remove(json_set(detail_json, '$.then_consolidation',
        json(CASE json_type(detail_json, '$.then_clarity') WHEN 'true' THEN 'true' ELSE 'false' END)),
        '$.then_clarity')
WHERE json_valid(detail_json) AND json_type(detail_json, '$.then_clarity') IN ('true', 'false');

UPDATE audit SET detail_json = json_remove(json_set(detail_json, '$.consolidation_mode',
        json_extract(detail_json, '$.clarity_mode')), '$.clarity_mode')
WHERE json_valid(detail_json) AND json_type(detail_json, '$.clarity_mode') = 'text';

UPDATE session_items SET payload_json = json_set(payload_json, '$.phase', CASE json_extract(payload_json, '$.phase')
    WHEN 'brainstorm' THEN 'brainstorming'
    WHEN 'fidelity_review' THEN 'fidelity_consolidation'
    END)
WHERE json_valid(payload_json)
    AND json_extract(payload_json, '$.phase') IN ('brainstorm', 'fidelity_review');

UPDATE session_items SET payload_json = json_set(payload_json, '$.source', 'brainstorming')
WHERE json_valid(payload_json) AND json_extract(payload_json, '$.source') = 'brainstorm';

UPDATE session_items SET payload_json = replace(replace(
        payload_json, '".clarity/failures/brainstorm/', '".consolidation/failures/brainstorming/'),
        '".clarity/', '".consolidation/')
WHERE instr(payload_json, '".clarity/') > 0;

UPDATE meta SET key = 'brainstorming_history_migrated.v2'
WHERE key = 'brainstorm_history_migrated.v2'
    AND NOT EXISTS (SELECT 1 FROM meta WHERE key = 'brainstorming_history_migrated.v2');
