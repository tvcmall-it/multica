CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_attachment_message ON tk.ticket_attachment (message_id) WHERE message_id IS NOT NULL;
