UPDATE tk.ticket t
SET acceptance_feedback = latest.reason
FROM (
    SELECT DISTINCT ON (a.ticket_id)
        a.ticket_id,
        a.payload->>'reason' AS reason
    FROM tk.ticket_activity a
    WHERE a.action = 'status_changed'
      AND a.payload->>'to' IN ('needs_info', 'deferred')
      AND btrim(COALESCE(a.payload->>'reason', '')) <> ''
    ORDER BY a.ticket_id, a.created_at DESC
) latest
WHERE t.id = latest.ticket_id
  AND t.status IN ('needs_info', 'deferred')
  AND btrim(COALESCE(t.acceptance_feedback, '')) = '';
