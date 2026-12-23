CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attachment_ticket ON tk.ticket_attachment (ticket_id, created_at DESC) WHERE ticket_id IS NOT NULL;
