-- Rename stored identifiers after 0015 has upgraded clarity to consolidation.
UPDATE runs SET workflow_id = CASE workflow_id
    WHEN 'consolidation' THEN 'fidelity'
    WHEN 'consolidation-validate' THEN 'fidelity-validate'
    END
WHERE workflow_id IN ('consolidation', 'consolidation-validate');

UPDATE step_execs SET step_type = 'fidelity' WHERE step_type = 'consolidation';

UPDATE work_items SET workflow = CASE workflow
    WHEN 'consolidation' THEN 'fidelity'
    WHEN 'consolidation-validate' THEN 'fidelity-validate'
    END
WHERE workflow IN ('consolidation', 'consolidation-validate');

UPDATE audit SET action = replace(action, 'consolidation', 'fidelity')
WHERE instr(action, 'consolidation') > 0;

UPDATE audit SET detail_json = json_set(detail_json, '$.workflow',
    replace(json_extract(detail_json, '$.workflow'), 'consolidation', 'fidelity'))
WHERE json_valid(detail_json)
    AND json_type(detail_json, '$.workflow') = 'text'
    AND json_extract(detail_json, '$.workflow') IN ('consolidation', 'consolidation-validate');

UPDATE audit SET detail_json = json_remove(json_set(detail_json, '$.then_fidelity',
    json(CASE json_type(detail_json, '$.then_consolidation')
        WHEN 'true' THEN 'true' ELSE 'false' END)), '$.then_consolidation')
WHERE json_valid(detail_json)
    AND json_type(detail_json, '$.then_consolidation') IN ('true', 'false');

UPDATE audit SET detail_json = json_remove(json_set(detail_json, '$.fidelity_mode',
    json_extract(detail_json, '$.consolidation_mode')), '$.consolidation_mode')
WHERE json_valid(detail_json) AND json_type(detail_json, '$.consolidation_mode') IS NOT NULL;

UPDATE session_items SET payload_json = json_set(payload_json, '$.phase', 'fidelity')
WHERE json_valid(payload_json)
    AND json_extract(payload_json, '$.phase') = 'fidelity_consolidation';

UPDATE session_items SET payload_json = replace(payload_json, '".consolidation/', '".fidelity/')
WHERE instr(payload_json, '".consolidation/') > 0;

UPDATE foundation_turns SET payload_json = json_set(payload_json, '$.phase', 'fidelity')
WHERE json_valid(payload_json)
    AND json_extract(payload_json, '$.phase') = 'fidelity_consolidation';

UPDATE foundation_turns SET payload_json = json_set(payload_json, '$.skill',
    'foundation-chat-fidelity')
WHERE json_valid(payload_json)
    AND json_extract(payload_json, '$.skill') = 'foundation-chat-consolidate';
