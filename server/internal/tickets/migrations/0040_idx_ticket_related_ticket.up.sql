CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_ticket_related_ticket ON tk.ticket (related_ticket_id) WHERE related_ticket_id IS NOT NULL;
