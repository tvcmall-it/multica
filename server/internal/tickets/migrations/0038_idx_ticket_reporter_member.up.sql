CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ticket_reporter_member ON tk.ticket (reporter_member_id, created_at DESC) WHERE reporter_member_id IS NOT NULL;
