DELETE FROM tk.ticket_activity
WHERE action IN ('survey_sent', 'survey_submitted')
  AND payload->>'backfilled' = 'true';
