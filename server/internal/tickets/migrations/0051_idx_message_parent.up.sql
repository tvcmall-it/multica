CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_message_parent ON tk.ticket_message (parent_id, created_at) WHERE parent_id IS NOT NULL;
