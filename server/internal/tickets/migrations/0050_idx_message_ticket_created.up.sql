CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_message_ticket_created ON tk.ticket_message (ticket_id, created_at, id);
