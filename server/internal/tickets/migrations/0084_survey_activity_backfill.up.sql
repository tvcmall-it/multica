INSERT INTO tk.ticket_activity
    (ticket_id, actor_type, actor_user_id, actor_member_id, actor_name, action, payload, created_at)
SELECT f.ticket_id,
       'system',
       NULL,
       NULL,
       'Multica',
       'survey_sent',
       jsonb_build_object('followup_id', f.id::text, 'status', 'sent', 'backfilled', true),
       COALESCE(f.sent_at, f.created_at)
FROM tk.survey_followups f
WHERE f.status = 'sent'
  AND NOT EXISTS (
      SELECT 1 FROM tk.ticket_activity a
      WHERE a.ticket_id = f.ticket_id
        AND a.action = 'survey_sent'
        AND a.payload->>'followup_id' = f.id::text
  );

INSERT INTO tk.ticket_activity
    (ticket_id, actor_type, actor_user_id, actor_member_id, actor_name, action, payload, created_at)
SELECT DISTINCT ON (r.followup_id)
       f.ticket_id,
       'member',
       m.user_id,
       f.reporter_member_id,
       COALESCE(NULLIF(u.name, ''), NULLIF(f.reporter_email, ''), '成员'),
       'survey_submitted',
       jsonb_build_object(
           'followup_id', f.id::text,
           'response_at', to_char(r.submitted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'backfilled', true
       ),
       r.submitted_at
FROM tk.survey_responses r
JOIN tk.survey_followups f ON f.id = r.followup_id
LEFT JOIN tk.ticket_member m ON m.id = f.reporter_member_id
LEFT JOIN public."user" u ON u.id = m.user_id
WHERE NOT EXISTS (
      SELECT 1 FROM tk.ticket_activity a
      WHERE a.ticket_id = f.ticket_id
        AND a.action = 'survey_submitted'
        AND a.payload->>'followup_id' = f.id::text
  )
ORDER BY r.followup_id, r.submitted_at ASC;
