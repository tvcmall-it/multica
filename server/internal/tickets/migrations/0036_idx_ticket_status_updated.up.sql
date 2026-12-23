CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ticket_status_updated ON tk.ticket (status, updated_at DESC, id);
