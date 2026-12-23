CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_activity_ticket_created ON tk.ticket_activity (ticket_id, created_at DESC, id);
